// -------------------- STORAGE KEYS --------------------
const STORAGE_USERS = "glmy_mail_users";
const STORAGE_MAIL_PREFIX = "glmy_mailbox_";

let currentUser = null;
let currentView = "inbox";       // inbox, sent, compose, detail
let selectedMessage = null;
let pendingAttachments = [];      // each: {name, dataURL, mime, size}
let composeRecipient = "";
let composeSubject = "";
let composeBodyHtml = "";         // rich text innerHTML

// Helper: get mailbox
function getUserMailbox(username) {
    const key = STORAGE_MAIL_PREFIX + username;
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : [];
}

function saveUserMailbox(username, messages) {
    const key = STORAGE_MAIL_PREFIX + username;
    localStorage.setItem(key, JSON.stringify(messages));
}

// Users management (username must end with @gLMY.com)
function getUsers() {
    const raw = localStorage.getItem(STORAGE_USERS);
    if (!raw) {
        const defaultUsers = [
            { username: "alice@gLMY.com", password: "alice123" },
            { username: "bob@gLMY.com", password: "bob123" }
        ];
        localStorage.setItem(STORAGE_USERS, JSON.stringify(defaultUsers));
        defaultUsers.forEach(u => {
            if (getUserMailbox(u.username).length === 0) saveUserMailbox(u.username, []);
        });
        return defaultUsers;
    }
    return JSON.parse(raw);
}

function saveUsers(users) {
    localStorage.setItem(STORAGE_USERS, JSON.stringify(users));
}

// Custom registration: enforce @gLMY.com
function registerUser(username, password) {
    if (!username.endsWith("@gLMY.com")) return { ok: false, error: "Username must end with @gLMY.com" };
    const users = getUsers();
    if (users.find(u => u.username === username)) return { ok: false, error: "User already exists" };
    users.push({ username, password });
    saveUsers(users);
    saveUserMailbox(username, []);
    return { ok: true };
}

function authenticate(username, password) {
    // SPECIAL DELETE ACCOUNT: if username === "DELETE" and password === "Lammy" -> wipe storage
    if (username === "DELETE" && password === "Lammy") {
        localStorage.clear();
        alert("🧹 All localStorage erased. Refresh the page to restart.");
        window.location.reload();
        return false;
    }
    const users = getUsers();
    return users.find(u => u.username === username && u.password === password) ? true : false;
}

// send message with rich body and attachments
function sendMessage(to, subject, bodyHTML, attachments) {
    if (!to || to.trim() === "") return { ok: false, error: "Recipient required" };
    const users = getUsers();
    if (!users.find(u => u.username === to)) return { ok: false, error: `User "${to}" does not exist` };
    const timestamp = new Date().toISOString();
    const messageId = Date.now() + "-" + Math.random().toString(36).substring(2);
    const messageObj = {
        id: messageId,
        from: currentUser,
        to: to,
        subject: subject || "(no subject)",
        bodyHTML: bodyHTML || "",
        timestamp: timestamp,
        attachments: attachments || []
    };
    // recipient inbox
    const recipientMail = getUserMailbox(to);
    recipientMail.push({ ...messageObj });
    saveUserMailbox(to, recipientMail);
    // sender sent
    const senderMail = getUserMailbox(currentUser);
    senderMail.push({ ...messageObj });
    saveUserMailbox(currentUser, senderMail);
    return { ok: true };
}

// delete single message from current user's mailbox (both inbox/sent context)
function deleteMessageById(messageId) {
    let mailbox = getUserMailbox(currentUser);
    const newMailbox = mailbox.filter(m => m.id !== messageId);
    saveUserMailbox(currentUser, newMailbox);
}

// convert files to dataURL (<10KB)
async function addAttachments(fileList, existing) {
    const newAtt = [];
    for (let i = 0; i < fileList.length; i++) {
        const file = fileList[i];
        if (file.size > 10000) {
            alert(`❌ ${file.name} exceeds 10KB, skipped.`);
            continue;
        }
        const dataURL = await new Promise(resolve => {
            const reader = new FileReader();
            reader.onload = e => resolve(e.target.result);
            reader.readAsDataURL(file);
        });
        newAtt.push({ name: file.name, mime: file.type, dataURL, size: file.size });
    }
    return [...existing, ...newAtt];
}

// ----- Rendering -----
function renderApp() {
    const root = document.getElementById("appRoot");
    if (!currentUser) {
        renderLogin(root);
        return;
    }
    renderMailApp(root);
}

function renderLogin(root) {
    root.innerHTML = `
        <div class="mail-app">
            <div class="app-header">
                <div class="logo-l">L</div>
                <div class="app-title">gLMY Mail</div>
            </div>
            <div class="login-screen">
                <div class="login-card">
                    <h2>✨ Welcome</h2>
                    <p style="margin:12px 0">Sign in or create account (@gLMY.com)</p>
                    <input type="text" id="loginUser" class="login-input" placeholder="username@gLMY.com">
                    <input type="password" id="loginPass" class="login-input" placeholder="password">
                    <div style="display:flex; gap:12px; margin:18px 0">
                        <button id="doLogin" class="btn btn-primary" style="flex:1">Login</button>
                        <button id="doRegister" class="btn btn-outline" style="flex:1">Register</button>
                    </div>
                    <div id="loginMsg" style="color:#e6396e; font-size:0.8rem;"></div>
                    <div style="margin-top:20px; font-size:0.7rem;">⚠️ Special: account DELETE / password Lammy → erase all data</div>
                </div>
            </div>
        </div>
    `;
    document.getElementById("doLogin")?.addEventListener("click", () => {
        const user = document.getElementById("loginUser").value.trim();
        const pwd = document.getElementById("loginPass").value;
        if (authenticate(user, pwd)) {
            currentUser = user;
            pendingAttachments = [];
            renderApp();
        } else {
            document.getElementById("loginMsg").innerText = "Invalid credentials or user not found";
        }
    });
    document.getElementById("doRegister")?.addEventListener("click", () => {
        const user = document.getElementById("loginUser").value.trim();
        const pwd = document.getElementById("loginPass").value;
        const res = registerUser(user, pwd);
        if (res.ok) {
            currentUser = user;
            renderApp();
        } else {
            document.getElementById("loginMsg").innerText = res.error || "Registration failed";
        }
    });
}

function renderMailApp(root) {
    const mailbox = getUserMailbox(currentUser);
    const inboxMsgs = mailbox.filter(m => m.to === currentUser);
    const sentMsgs = mailbox.filter(m => m.from === currentUser);

    let mainContent = "";
    if (currentView === "compose") {
        mainContent = renderCompose();
    } else if (currentView === "detail" && selectedMessage) {
        mainContent = renderMessageDetail(selectedMessage);
    } else {
        const list = currentView === "inbox" ? inboxMsgs : sentMsgs;
        mainContent = renderMessageList(list, currentView);
    }

    const activeInbox = currentView === "inbox" ? "active" : "";
    const activeSent = currentView === "sent" ? "active" : "";
    const activeCompose = currentView === "compose" ? "active" : "";

    root.innerHTML = `
        <div class="mail-app">
            <div class="app-header">
                <div class="logo-l">L</div>
                <div class="app-title">gLMY Mail · ${currentUser}</div>
            </div>
            <div class="mail-layout">
                <div class="sidebar">
                    <div class="user-greeting">📬 ${currentUser}</div>
                    <button class="nav-btn ${activeInbox}" data-nav="inbox">📥 Inbox</button>
                    <button class="nav-btn ${activeSent}" data-nav="sent">📤 Sent</button>
                    <button class="nav-btn ${activeCompose}" data-nav="compose">✏️ Compose</button>
                    <button class="nav-btn logout-btn" id="logoutBtn">🚪 Logout</button>
                </div>
                <div class="main-panel">
                    <div class="toolbar">
                        <span class="folder-title">${currentView === "inbox" ? "Inbox" : currentView === "sent" ? "Sent" : "New Message"}</span>
                        ${currentView !== "compose" ? `<button id="quickCompose" class="compose-btn">+ Compose</button>` : ""}
                    </div>
                    <div class="content-area" id="dynamicContent">
                        ${mainContent}
                    </div>
                </div>
            </div>
        </div>
    `;

    document.querySelectorAll("[data-nav]").forEach(btn => {
        btn.addEventListener("click", (e) => {
            currentView = btn.getAttribute("data-nav");
            if (currentView !== "detail") selectedMessage = null;
            renderApp();
        });
    });
    document.getElementById("logoutBtn")?.addEventListener("click", () => {
        currentUser = null;
        renderApp();
    });
    document.getElementById("quickCompose")?.addEventListener("click", () => {
        currentView = "compose";
        renderApp();
    });
    if (currentView === "compose") attachComposeEvents();
    if (currentView !== "compose" && currentView !== "detail") attachListEvents();
    if (currentView === "detail" && selectedMessage) attachDetailEvents();
}

function renderMessageList(msgs, type) {
    if (!msgs.length) return `<div style="text-align:center;padding:60px">📭 No messages yet</div>`;
    const sorted = [...msgs].sort((a,b) => new Date(b.timestamp) - new Date(a.timestamp));
    return `<div>` + sorted.map(msg => {
        const other = type === "inbox" ? msg.from : msg.to;
        const timestampLocal = new Date(msg.timestamp).toLocaleString();
        const hasAtt = msg.attachments?.length > 0;
        return `
            <div class="msg-card" data-msg-id="${msg.id}">
                <div class="msg-info">
                    <div class="msg-subject">${escapeHtml(msg.subject)}</div>
                    <div class="msg-meta">
                        <span><strong>${type === "inbox" ? "From:" : "To:"}</strong> ${escapeHtml(other)}</span>
                        <span>🕒 ${timestampLocal}</span>
                        ${hasAtt ? `<span>📎 ${msg.attachments.length} file(s)</span>` : ""}
                    </div>
                </div>
                <button class="delete-msg-icon" data-del-id="${msg.id}">🗑 Delete</button>
            </div>
        `;
    }).join('') + `</div>`;
}

function renderCompose() {
    const attHtml = pendingAttachments.map((att, idx) => `
        <div class="attach-tag">📄 ${escapeHtml(att.name)} (${(att.size/1024).toFixed(1)}KB) <button data-rem-idx="${idx}" class="remove-attach" style="background:none;border:none;cursor:pointer;">✖</button></div>
    `).join('');
    return `
        <div>
            <div class="form-field">
                <label>To:</label>
                <input type="text" id="composeTo" value="${escapeHtml(composeRecipient)}" placeholder="username@gLMY.com">
            </div>
            <div class="form-field">
                <label>Subject:</label>
                <input type="text" id="composeSubject" value="${escapeHtml(composeSubject)}">
            </div>
            <div class="form-field">
                <label>Message (rich text):</label>
                <div class="rich-editor-toolbar">
                    <button type="button" class="rich-btn" data-cmd="bold"><b>B</b></button>
                    <button type="button" class="rich-btn" data-cmd="foreColor" data-value="#e6396e">🎨 Color</button>
                    <select id="fontSizeSelect" class="rich-btn" style="width:auto">
                        <option value="3">Size 3</option><option value="5">Size 5</option><option value="7">Size 7</option>
                        <option value="12">12px</option><option value="18">18px</option><option value="24">24px</option><option value="32">32px</option>
                    </select>
                    <select id="fontFamilySelect" class="rich-btn">
                        <option value="Arial">Arial</option><option value="Georgia">Georgia</option><option value="Courier New">Monospace</option>
                    </select>
                    <button type="button" class="rich-btn" data-cmd="italic">I</button>
                </div>
                <div id="richEditor" class="rich-editor" contenteditable="true">${composeBodyHtml}</div>
            </div>
            <div class="form-field">
                <label>Attachments (each < 10KB):</label>
                <input type="file" id="attachFiles" multiple>
                <div class="attachments-area" id="attachmentsPreview">${attHtml || '<span>No attachments</span>'}</div>
            </div>
            <div class="flex-btns">
                <button id="sendEmailBtn" class="btn btn-primary">✈️ Send</button>
                <button id="cancelComposeBtn" class="btn btn-outline">Cancel</button>
            </div>
            <div id="composeStatus"></div>
        </div>
    `;
}

function attachComposeEvents() {
    const editor = document.getElementById("richEditor");
    const sendBtn = document.getElementById("sendEmailBtn");
    const cancelBtn = document.getElementById("cancelComposeBtn");
    const toInput = document.getElementById("composeTo");
    const subjInput = document.getElementById("composeSubject");
    const fileInput = document.getElementById("attachFiles");

    // rich formatting
    document.querySelectorAll("[data-cmd]").forEach(btn => {
        btn.addEventListener("click", () => {
            const cmd = btn.getAttribute("data-cmd");
            if (cmd === "foreColor") {
                const color = btn.getAttribute("data-value") || prompt("Enter color (#rrggbb or name)", "#e6396e");
                if (color) document.execCommand("foreColor", false, color);
            } else {
                document.execCommand(cmd, false, null);
            }
            editor.focus();
        });
    });
    const sizeSelect = document.getElementById("fontSizeSelect");
    sizeSelect?.addEventListener("change", () => {
        let val = sizeSelect.value;
        if (val === "3") document.execCommand("fontSize", false, "3");
        else if (val === "5") document.execCommand("fontSize", false, "5");
        else if (val === "7") document.execCommand("fontSize", false, "7");
        else document.execCommand("fontSize", false, "7"); // fallback, but we apply inline style custom
        // For custom px we do manual
        if (["12","18","24","32"].includes(val)) {
            document.execCommand("styleWithCSS", false, true);
            document.execCommand("fontSize", false, "7");
            const selection = window.getSelection();
            if (!selection.isCollapsed) {
                const span = document.createElement("span");
                span.style.fontSize = val + "px";
                const range = selection.getRangeAt(0);
                range.surroundContents(span);
            }
        }
        editor.focus();
    });
    document.getElementById("fontFamilySelect")?.addEventListener("change", (e) => {
        document.execCommand("fontName", false, e.target.value);
        editor.focus();
    });

    // attachments preview & remove
    function refreshAttachUI() {
        const container = document.getElementById("attachmentsPreview");
        if (container) {
            if (pendingAttachments.length === 0) container.innerHTML = "<span>No attachments</span>";
            else {
                container.innerHTML = pendingAttachments.map((att, idx) => `
                    <div class="attach-tag">📄 ${escapeHtml(att.name)} (${(att.size/1024).toFixed(1)}KB) <button data-rem-idx="${idx}" class="remove-attach" style="background:none;border:none;cursor:pointer;">✖</button></div>
                `).join('');
                document.querySelectorAll(".remove-attach").forEach(btn => {
                    btn.addEventListener("click", (e) => {
                        const idx = parseInt(btn.getAttribute("data-rem-idx"));
                        pendingAttachments.splice(idx, 1);
                        refreshAttachUI();
                    });
                });
            }
        }
    }
    fileInput?.addEventListener("change", async (e) => {
        const files = Array.from(e.target.files);
        if (files.length) {
            pendingAttachments = await addAttachments(files, pendingAttachments);
            refreshAttachUI();
            fileInput.value = "";
        }
    });
    refreshAttachUI();

    sendBtn?.addEventListener("click", async () => {
        const to = toInput.value.trim();
        const subject = subjInput.value;
        const bodyHtml = editor.innerHTML;
        if (!to) {
            document.getElementById("composeStatus").innerHTML = `<span style="color:#e6396e;">Recipient missing</span>`;
            return;
        }
        const result = sendMessage(to, subject, bodyHtml, pendingAttachments);
        if (result.ok) {
            composeRecipient = ""; composeSubject = ""; composeBodyHtml = ""; pendingAttachments = [];
            currentView = "inbox";
            renderApp();
        } else {
            document.getElementById("composeStatus").innerHTML = `<span style="color:#e6396e;">${result.error}</span>`;
        }
    });
    cancelBtn?.addEventListener("click", () => {
        currentView = "inbox";
        renderApp();
    });
}

function renderMessageDetail(msg) {
    const attachHtml = (msg.attachments || []).map(att => `
        <div class="attach-tag">📎 ${escapeHtml(att.name)} (${(att.size/1024).toFixed(1)}KB) <a href="${att.dataURL}" download="${escapeHtml(att.name)}" style="margin-left:8px;">⬇️</a></div>
    `).join('');
    return `
        <div>
            <div><strong>From:</strong> ${escapeHtml(msg.from)}</div>
            <div><strong>To:</strong> ${escapeHtml(msg.to)}</div>
            <div><strong>Subject:</strong> ${escapeHtml(msg.subject)}</div>
            <div><strong>Sent:</strong> ${new Date(msg.timestamp).toLocaleString()}</div>
            <hr>
            <div class="message-body">${msg.bodyHTML || "<em>No content</em>"}</div>
            ${attachHtml ? `<div><strong>Attachments:</strong><div class="attachments-area">${attachHtml}</div></div>` : ""}
            <div class="flex-btns">
                <button id="deleteDetailBtn" class="btn danger">🗑 Delete message</button>
                <button id="replyBtn" class="btn btn-primary">✉️ Reply</button>
                <button id="backBtn" class="btn btn-outline">← Back</button>
            </div>
        </div>
    `;
}

function attachDetailEvents() {
    document.getElementById("deleteDetailBtn")?.addEventListener("click", () => {
        if (selectedMessage) {
            deleteMessageById(selectedMessage.id);
            selectedMessage = null;
            currentView = "inbox";
            renderApp();
        }
    });
    document.getElementById("backBtn")?.addEventListener("click", () => {
        currentView = "inbox";
        selectedMessage = null;
        renderApp();
    });
    document.getElementById("replyBtn")?.addEventListener("click", () => {
        if (selectedMessage) {
            composeRecipient = selectedMessage.from;
            composeSubject = selectedMessage.subject.startsWith("Re:") ? selectedMessage.subject : `Re: ${selectedMessage.subject}`;
            composeBodyHtml = `<br><br><blockquote style="border-left:3px solid #ff8c9e; padding-left:12px;">---- Original from ${selectedMessage.from} at ${new Date(selectedMessage.timestamp).toLocaleString()} ----<br>${selectedMessage.bodyHTML || ""}</blockquote>`;
            pendingAttachments = [];
            currentView = "compose";
            renderApp();
        }
    });
}

function attachListEvents() {
    document.querySelectorAll(".msg-card").forEach(card => {
        const msgId = card.getAttribute("data-msg-id");
        card.addEventListener("click", (e) => {
            if (e.target.classList.contains("delete-msg-icon")) return;
            const mailbox = getUserMailbox(currentUser);
            const found = mailbox.find(m => m.id === msgId);
            if (found) {
                selectedMessage = found;
                currentView = "detail";
                renderApp();
            }
        });
        const delBtn = card.querySelector(".delete-msg-icon");
        if (delBtn) {
            delBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                const id = delBtn.getAttribute("data-del-id");
                deleteMessageById(id);
                renderApp();
            });
        }
    });
}

function escapeHtml(str) {
    if (!str) return "";
    return str.replace(/[&<>]/g, (m) => {
        if (m === "&") return "&amp;";
        if (m === "<") return "&lt;";
        if (m === ">") return "&gt;";
        return m;
    });
}

// bootstrap demo messages:
function initDemo() {
    const users = getUsers();
    if (getUserMailbox("alice@gLMY.com").length === 0) {
        const demoMsg = {
            id: "demo1", from: "bob@gLMY.com", to: "alice@gLMY.com", subject: "Welcome!",
            bodyHTML: "<b>Hello Alice</b>, you can use <span style='color:#ff5e8b'>rich text</span> and attachments!",
            timestamp: new Date().toISOString(), attachments: []
        };
        saveUserMailbox("alice@gLMY.com", [demoMsg]);
        const bobSent = getUserMailbox("bob@gLMY.com");
        bobSent.push({...demoMsg});
        saveUserMailbox("bob@gLMY.com", bobSent);
    }
}
initDemo();
renderApp();