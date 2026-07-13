const DEFAULT_API_BASE = "http://localhost:8000";

const els = {
  status: document.getElementById("status"),
  settingsButton: document.getElementById("settingsButton"),
  settingsPanel: document.getElementById("settingsPanel"),
  apiBase: document.getElementById("apiBase"),
  saveSettings: document.getElementById("saveSettings"),
  tabs: Array.from(document.querySelectorAll(".tab")),
  profileTab: document.getElementById("profileTab"),
  commentsTab: document.getElementById("commentsTab"),
  getDetails: document.getElementById("getDetails"),
  captureProfile: document.getElementById("captureProfile"),
  knownCandidate: document.getElementById("knownCandidate"),
  profileResult: document.getElementById("profileResult"),
  persona: document.getElementById("persona"),
  readPost: document.getElementById("readPost"),
  postText: document.getElementById("postText"),
  suggestComments: document.getElementById("suggestComments"),
  commentResult: document.getElementById("commentResult")
};

init();

function init() {
  chrome.storage?.sync.get({ apiBase: DEFAULT_API_BASE }, ({ apiBase }) => {
    els.apiBase.value = apiBase;
  });

  els.settingsButton.addEventListener("click", () => {
    els.settingsPanel.classList.toggle("hidden");
  });
  els.saveSettings.addEventListener("click", saveSettings);
  els.getDetails.addEventListener("click", getDetails);
  els.captureProfile.addEventListener("click", captureProfile);
  els.readPost.addEventListener("click", readVisiblePostText);
  els.suggestComments.addEventListener("click", suggestComments);

  for (const tab of els.tabs) {
    tab.addEventListener("click", () => activateTab(tab.dataset.tab));
  }
}

function activateTab(name) {
  for (const tab of els.tabs) {
    tab.classList.toggle("active", tab.dataset.tab === name);
  }
  els.profileTab.classList.toggle("hidden", name !== "profile");
  els.commentsTab.classList.toggle("hidden", name !== "comments");
}

function saveSettings() {
  const apiBase = els.apiBase.value.trim() || DEFAULT_API_BASE;
  chrome.storage?.sync.set({ apiBase }, () => setStatus("Settings saved"));
}

async function getDetails() {
  setProfileButtonsDisabled(true);
  setStatus("Reading current tab");
  const page = await getLinkedInProfileDetailsText();

  setStatus("Getting visible details");
  const result = await postJson("/agents/profile-confidence", {
    visible_text: buildProfileCaptureText(page),
    profile_url: page.url,
    known_candidate: null
  });
  showProfileResult(els.profileResult, result);
  setStatus(contactStatus(page));
  setProfileButtonsDisabled(false);
}

async function captureProfile() {
  setProfileButtonsDisabled(true);
  setStatus("Reading current tab");
  const page = await getLinkedInProfileDetailsText();
  const knownCandidate = parseKnownCandidate();
  if (knownCandidate instanceof Error) {
    showResult(els.profileResult, { error: knownCandidate.message });
    setStatus("Fix candidate JSON");
    setProfileButtonsDisabled(false);
    return;
  }

  setStatus("Scoring profile");
  const result = await postJson("/agents/profile-confidence", {
    visible_text: buildProfileCaptureText(page),
    profile_url: page.url,
    known_candidate: knownCandidate
  });
  showProfileResult(els.profileResult, result);
  setStatus(contactStatus(page));
  setProfileButtonsDisabled(false);
}

async function readVisiblePostText() {
  setStatus("Reading current tab");
  const page = await getVisiblePageText();
  els.postText.value = page.text;
  setStatus("Page text copied");
}

async function suggestComments() {
  const postText = els.postText.value.trim();
  if (!postText) {
    setStatus("Post text required");
    return;
  }

  setStatus("Generating suggestions");
  const result = await postJson("/agents/suggest-comments", {
    post_text: postText,
    persona: els.persona.value.trim() || "IT staffing recruiter"
  });
  showCommentResult(els.commentResult, result);
  setStatus("Suggestions ready");
}

async function getVisiblePageText() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const [result] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => {
      const text = document.body?.innerText || "";
      return text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .join("\n")
        .slice(0, 20000);
    }
  });

  return { text: result.result, url: tab.url };
}

async function getLinkedInProfileDetailsText() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const [result] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: async () => {
      const beforeText = normalizeText(document.body?.innerText || "");
      const contactTrigger = findContactInfoTrigger();
      let contactModalOpened = false;
      let contactText = "";
      let contactTriggerLabel = "";

      if (contactTrigger) {
        contactTriggerLabel = visibleLabel(contactTrigger);
        contactTrigger.click();
        const dialog = await waitForContactDialog(2500);
        contactModalOpened = Boolean(dialog);
        contactText = normalizeText(dialog?.innerText || "");
      }

      return {
        pageText: beforeText,
        contactText,
        contactModalOpened,
        contactTriggerFound: Boolean(contactTrigger),
        contactTriggerLabel
      };

      function findContactInfoTrigger() {
        const candidates = Array.from(document.querySelectorAll("a, button"));
        const visibleCandidates = candidates.filter(isVisible);
        return (
          visibleCandidates.find((node) => {
            const href = node.getAttribute("href") || "";
            return /\/overlay\/contact-info\/?/.test(href);
          }) ||
          visibleCandidates.find((node) => {
            const label = visibleLabel(node).toLowerCase();
            return label === "contact info" || label.includes(" contact info");
          })
        );
      }

      async function waitForContactDialog(timeoutMs) {
        const startedAt = Date.now();
        while (Date.now() - startedAt < timeoutMs) {
          const dialogs = Array.from(document.querySelectorAll('[role="dialog"], .artdeco-modal'));
          const contactDialog = dialogs.find((dialog) => {
            const text = (dialog.innerText || "").toLowerCase();
            return text.includes("contact info") || text.includes("profile") || text.includes("@");
          });
          if (contactDialog) return contactDialog;
          await wait(150);
        }
        return null;
      }

      function visibleLabel(node) {
        return [
          node.innerText,
          node.textContent,
          node.getAttribute("aria-label"),
          node.getAttribute("href")
        ]
          .filter(Boolean)
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
      }

      function isVisible(node) {
        const rect = node.getBoundingClientRect();
        const style = window.getComputedStyle(node);
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          style.visibility !== "hidden" &&
          style.display !== "none"
        );
      }

      function normalizeText(text) {
        return text
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
          .join("\n")
          .slice(0, 20000);
      }

      function wait(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
      }
    }
  });

  return { ...result.result, url: tab.url };
}

function buildProfileCaptureText(page) {
  return [
    "LINKEDIN PROFILE PAGE TEXT:",
    page.pageText || page.text || "",
    "",
    "LINKEDIN CONTACT INFO MODAL:",
    `contact_trigger_found=${Boolean(page.contactTriggerFound)}`,
    `contact_modal_opened=${Boolean(page.contactModalOpened)}`,
    `contact_trigger_label=${page.contactTriggerLabel || ""}`,
    page.contactText || ""
  ].join("\n");
}

function contactStatus(page) {
  if (page.contactModalOpened) return "Details ready";
  if (page.contactTriggerFound) return "Contact button found, modal not opened";
  return "Contact button not found";
}

function setProfileButtonsDisabled(disabled) {
  els.getDetails.disabled = disabled;
  els.captureProfile.disabled = disabled;
}

async function postJson(path, body) {
  const base = els.apiBase.value.trim() || DEFAULT_API_BASE;
  try {
    const response = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const data = await response.json();
    if (!response.ok) {
      return { error: data.detail || "Request failed", status: response.status };
    }
    return data;
  } catch (error) {
    return { error: error.message };
  }
}

function parseKnownCandidate() {
  const raw = els.knownCandidate.value.trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return new Error("Known candidate must be valid JSON.");
  }
}

function showResult(element, result) {
  element.classList.remove("empty");
  element.classList.add("json-result");
  element.textContent = JSON.stringify(result, null, 2);
}

function showProfileResult(element, result) {
  if (result.error) {
    showError(element, result.error);
    return;
  }

  const profile = result.extracted_profile || {};
  const contact = result.enrichment?.contact || {};
  const confidence = result.confidence || {};
  const emails = contact.emails || profile.visible_emails || [];
  const phones = contact.phones || profile.visible_phones || [];
  const websites = contact.websites || profile.visible_websites || [];
  const skills = profile.skills || [];
  const warning = readableWarning(profile.model_warning);

  element.classList.remove("empty", "json-result");
  element.innerHTML = `
    <article class="profile-card">
      <div class="profile-head">
        <div>
          <h2>${escapeHtml(profile.name || "Profile details")}</h2>
          <p>${escapeHtml(profile.title || "Title not found")}</p>
        </div>
        ${confidenceBadge(confidence)}
      </div>

      ${fieldGrid([
        ["Company", profile.company],
        ["Location", profile.location],
        ["Education", profile.education]
      ])}

      <section class="section-block">
        <h3>Contact Info</h3>
        ${contactList("Email", emails)}
        ${contactList("Phone", phones)}
        ${contactList("Website", websites)}
      </section>

      ${
        skills.length
          ? `<section class="section-block"><h3>Skills</h3><div class="chips">${skills.map((skill) => `<span>${escapeHtml(skill)}</span>`).join("")}</div></section>`
          : ""
      }

      ${confidenceSummary(confidence)}
      ${warning ? `<div class="notice">${escapeHtml(warning)}</div>` : ""}
    </article>
  `;
}

function showCommentResult(element, result) {
  if (result.error) {
    showError(element, result.error);
    return;
  }

  const comments = result.comments || [];
  element.classList.remove("empty", "json-result");
  element.innerHTML = `
    <div class="comment-list">
      ${
        comments.length
          ? comments
              .map(
                (comment) => `
                  <article class="comment-card">
                    <h3>${escapeHtml(comment.style || "Option")}</h3>
                    <p>${escapeHtml(comment.text || "")}</p>
                  </article>
                `
              )
              .join("")
          : `<div class="empty-state">No comment suggestions returned.</div>`
      }
    </div>
  `;
}

function showError(element, message) {
  element.classList.remove("empty", "json-result");
  element.innerHTML = `<div class="error-state"><strong>Request failed</strong><p>${escapeHtml(String(message))}</p></div>`;
}

function fieldGrid(items) {
  return `
    <section class="detail-grid">
      ${items
        .map(
          ([label, value]) => `
            <div>
              <span>${escapeHtml(label)}</span>
              <strong>${escapeHtml(value || "Not found")}</strong>
            </div>
          `
        )
        .join("")}
    </section>
  `;
}

function contactList(label, values) {
  const cleanValues = (values || []).filter(Boolean);
  return `
    <div class="contact-row">
      <span>${escapeHtml(label)}</span>
      <div>
        ${
          cleanValues.length
            ? cleanValues.map((value) => `<strong>${escapeHtml(value)}</strong>`).join("")
            : `<em>Not visible</em>`
        }
      </div>
    </div>
  `;
}

function confidenceBadge(confidence) {
  if (confidence.match_score === null || confidence.match_score === undefined) {
    return `<span class="badge neutral">Visible only</span>`;
  }

  const low = Boolean(confidence.is_low_confidence);
  return `<span class="badge ${low ? "warn" : "good"}">${escapeHtml(String(confidence.match_score))}% match</span>`;
}

function confidenceSummary(confidence) {
  if (!confidence.note && confidence.match_score === null) return "";
  return `
    <section class="section-block compact">
      <h3>Match Confidence</h3>
      <p>${escapeHtml(confidence.note || `${confidence.match_score}% profile match confidence.`)}</p>
    </section>
  `;
}

function readableWarning(warning) {
  if (!warning) return "";
  if (typeof warning === "string") {
    if (warning.includes("OpenRouter returned empty content")) {
      return "Profile fields were partially unavailable from the model. Visible contact details were still extracted.";
    }
    return warning;
  }
  return "The model response could not be parsed cleanly. Visible contact details were still extracted.";
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function setStatus(message) {
  els.status.textContent = message;
}
