const DEFAULT_API_BASE = "http://localhost:8000";
let lastExtractedProfile = null;
let lastCandidateIntelligence = null;

const els = {
  status: document.getElementById("status"),
  statusBanner: document.getElementById("statusBanner"),
  settingsButton: document.getElementById("settingsButton"),
  settingsPanel: document.getElementById("settingsPanel"),
  apiBase: document.getElementById("apiBase"),
  saveSettings: document.getElementById("saveSettings"),
  resetSettings: document.getElementById("resetSettings"),
  tabs: Array.from(document.querySelectorAll(".tab")),
  profileTab: document.getElementById("profileTab"),
  commentsTab: document.getElementById("commentsTab"),
  outreachTab: document.getElementById("outreachTab"),
  getDetails: document.getElementById("getDetails"),
  enrichCandidate: document.getElementById("enrichCandidate"),
  jobDescription: document.getElementById("jobDescription"),
  candidateUrls: document.getElementById("candidateUrls"),
  knownCandidate: document.getElementById("knownCandidate"),
  profileResult: document.getElementById("profileResult"),
  commentRole: document.getElementById("commentRole"),
  commentGoal: document.getElementById("commentGoal"),
  persona: document.getElementById("persona"),
  commentResult: document.getElementById("commentResult"),
  outreachRequirement: document.getElementById("outreachRequirement"),
  outreachBackground: document.getElementById("outreachBackground"),
  outreachChannel: document.getElementById("outreachChannel"),
  outreachTone: document.getElementById("outreachTone"),
  generateOutreach: document.getElementById("generateOutreach"),
  outreachResult: document.getElementById("outreachResult")
};

init();

function init() {
  chrome.storage?.sync.get({ apiBase: DEFAULT_API_BASE }, ({ apiBase }) => {
    try {
      els.apiBase.value = getApiBase(apiBase);
      setStatus("Ready to help", "success");
    } catch (error) {
      els.apiBase.value = DEFAULT_API_BASE;
      setStatus("Reset invalid backend URL to default", "error");
      chrome.storage?.sync.set({ apiBase: DEFAULT_API_BASE });
      console.error("Invalid stored apiBase", apiBase, error);
    }
  });

  els.settingsButton.addEventListener("click", () => {
    els.settingsPanel.classList.toggle("hidden");
  });
  els.saveSettings.addEventListener("click", saveSettings);
  els.resetSettings.addEventListener("click", resetSettings);
  els.getDetails.addEventListener("click", getDetails);
  els.enrichCandidate.addEventListener("click", enrichCandidate);
  els.generateOutreach.addEventListener("click", generateOutreach);
  els.persona.addEventListener("input", schedulePersonaSave);
  els.persona.addEventListener("change", savePersona);
  els.commentRole.addEventListener("change", savePersona);
  els.commentGoal.addEventListener("change", savePersona);
  chrome.storage?.sync.get({
    persona: "",
    commentRole: "HR recruiter",
    commentGoal: "build a genuine professional connection"
  }, ({ persona, commentRole, commentGoal }) => {
    els.persona.value = persona;
    els.commentRole.value = commentRole;
    els.commentGoal.value = commentGoal;
  });

  for (const tab of els.tabs) {
    tab.addEventListener("click", () => activateTab(tab.dataset.tab));
  }

  activateTab("profile");
}

function savePersona() {
  chrome.storage?.sync.set({
    persona: els.persona.value.trim(),
    commentRole: els.commentRole.value,
    commentGoal: els.commentGoal.value
  });
}

let personaSaveTimer;
function schedulePersonaSave() {
  clearTimeout(personaSaveTimer);
  personaSaveTimer = setTimeout(savePersona, 250);
}

function activateTab(name) {
  for (const tab of els.tabs) {
    tab.classList.toggle("active", tab.dataset.tab === name);
  }
  els.profileTab.classList.toggle("hidden", name !== "profile");
  els.commentsTab.classList.toggle("hidden", name !== "comments");
  els.outreachTab.classList.toggle("hidden", name !== "outreach");
  if (name === "outreach" && !els.outreachRequirement.value.trim()) {
    els.outreachRequirement.value = els.jobDescription.value.trim();
  }
}

async function generateOutreach() {
  const requirementSummary = els.outreachRequirement.value.trim() || els.jobDescription.value.trim();

  if (!requirementSummary) {
    showError(els.outreachResult, "Add a job description in the Profile or Outreach tab first.");
    setStatus("A job description is required", "error");
    return;
  }

  els.generateOutreach.disabled = true;
  try {
    let candidateBackground = els.outreachBackground.value.trim();
    if (!candidateBackground && lastCandidateIntelligence) {
      candidateBackground = candidateIntelligenceToBackground(lastCandidateIntelligence);
    }
    if (!candidateBackground && lastExtractedProfile) {
      candidateBackground = profileToCandidateBackground(lastExtractedProfile);
    }
    if (!candidateBackground) {
      setStatus("Reading the current LinkedIn profile…", "loading");
      const page = await getLinkedInProfileDetailsText();
      setStatus("Structuring candidate background…", "loading");
      const profileResult = await postJson("/agents/profile-confidence", {
        visible_text: buildProfileCaptureText(page),
        profile_url: page.url,
        known_candidate: null
      });
      if (profileResult.error) {
        showError(els.outreachResult, profileResult.error);
        setStatus("Could not capture candidate details", "error");
        return;
      }
      lastExtractedProfile = profileResult.extracted_profile || null;
      candidateBackground = profileToCandidateBackground(lastExtractedProfile);
    }

    if (!candidateBackground) {
      showError(els.outreachResult, "No reliable candidate details were found on the current page.");
      setStatus("Candidate details were not found", "error");
      return;
    }

    els.outreachRequirement.value = requirementSummary;
    els.outreachBackground.value = candidateBackground;
    setStatus("Drafting personalized outreach…", "loading");
    const result = await postJson("/agents/draft-outreach", {
      requirement_summary: requirementSummary,
      candidate_background: candidateBackground,
      channel: els.outreachChannel.value,
      tone: els.outreachTone.value.trim() || "warm, direct, specific"
    });
    showOutreachResult(els.outreachResult, result);
    setStatus(result.error ? "Outreach draft failed" : "Outreach draft ready", result.error ? "error" : "success");
  } catch (error) {
    showError(els.outreachResult, error.message || "Unable to capture the current profile.");
    setStatus("Automatic outreach failed", "error");
  } finally {
    els.generateOutreach.disabled = false;
  }
}

function saveSettings() {
  const raw = els.apiBase.value.trim() || DEFAULT_API_BASE;
  try {
    const validated = getApiBase(raw);
    chrome.storage?.sync.set({ apiBase: validated }, () => {
      els.apiBase.value = validated;
      setStatus("Settings saved", "success");
    });
  } catch {
    setStatus("Invalid backend URL", "error");
  }
}

function resetSettings() {
  els.apiBase.value = DEFAULT_API_BASE;
  chrome.storage?.sync.set({ apiBase: DEFAULT_API_BASE }, () => {
    setStatus("Defaults restored", "success");
  });
}

function getApiBase(rawUrl = "") {
  const value = rawUrl.trim() || DEFAULT_API_BASE;
  const url = new URL(value);
  if (!url.protocol.startsWith("http")) {
    throw new Error("Invalid protocol");
  }
  return url.href.replace(/\/+$/, "");
}

async function getDetails() {
  setActionButtonsDisabled(true);
  setStatus("Reading the current tab…", "loading");
  try {
    const page = await getLinkedInProfileDetailsText();
    setStatus("Extracting profile details…", "loading");
    const result = await postJson("/agents/profile-confidence", {
      visible_text: buildProfileCaptureText(page),
      profile_url: page.url,
      known_candidate: null
    });
    if (!result.error) {
      lastExtractedProfile = result.extracted_profile || null;
      if (!els.outreachBackground.value.trim()) {
        els.outreachBackground.value = profileToCandidateBackground(lastExtractedProfile);
      }
    }
    setStatus("Rendering profile…", "loading");
    showProfileResult(els.profileResult, result);
    setStatus(result.error ? "Request failed" : contactStatus(page), result.error ? "error" : "success");
  } catch (error) {
    showError(els.profileResult, error.message || "Unable to read the current tab.");
    setStatus("Unable to read the current tab", "error");
  } finally {
    setActionButtonsDisabled(false);
  }
}

async function enrichCandidate() {
  const jdText = els.jobDescription.value.trim();
  if (!jdText) {
    setStatus("Paste a job description first", "error");
    return;
  }

  setActionButtonsDisabled(true);
  setStatus("Reading the current tab…", "loading");
  try {
    const page = await getLinkedInProfileDetailsText();

    setStatus("Extracting recent posts…", "loading");
    const candidateUrls = els.candidateUrls.value
      .split(/\n|,/)
      .map((value) => value.trim())
      .filter(Boolean);

    setStatus("Analyzing candidate profile…", "loading");
    const result = await postJson("/agents/enrich-candidate", {
      jd_text: jdText,
      visible_text: buildProfileCaptureText(page),
      candidate_urls: candidateUrls,
      known_candidate: parseKnownCandidate(),
      candidate_name: null
    });

    if (!result.error) {
      lastCandidateIntelligence = result;
      if (!els.outreachRequirement.value.trim()) {
        els.outreachRequirement.value = jdText;
      }
      if (!els.outreachBackground.value.trim()) {
        els.outreachBackground.value = candidateIntelligenceToBackground(result);
      }
    }

    setStatus("Displaying results…", "loading");
    showEnrichmentResult(els.profileResult, result);
    setStatus(result.error ? "Enrichment failed" : "Candidate enriched", result.error ? "error" : "success");
  } catch (error) {
    showError(els.profileResult, error.message || "Unable to enrich the candidate.");
    setStatus("Unable to enrich the candidate", "error");
  } finally {
    setActionButtonsDisabled(false);
  }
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

function profileToCandidateBackground(profile) {
  if (!profile) return "";
  const fields = [
    ["Name", profile.name],
    ["Current title", profile.title],
    ["Company", profile.company],
    ["Location", profile.location],
    ["Education", profile.education],
    ["Skills", Array.isArray(profile.skills) ? profile.skills.join(", ") : profile.skills]
  ];
  return fields
    .filter(([, value]) => value)
    .map(([label, value]) => `${label}: ${value}`)
    .join("\n");
}

function candidateIntelligenceToBackground(result) {
  if (!result) return "";
  const parts = [];
  if (result.candidate_name && result.candidate_name !== "Candidate") {
    parts.push(`Name: ${result.candidate_name}`);
  }
  if (result.summary) parts.push(`Profile summary: ${result.summary}`);
  if (result.strengths?.length) parts.push(`Relevant strengths: ${result.strengths.join("; ")}`);
  if (result.evidence?.length) parts.push(`Supporting evidence: ${result.evidence.join("; ")}`);
  return parts.join("\n");
}

function contactStatus(page) {
  if (page.contactModalOpened) return "Details ready";
  if (page.contactTriggerFound) return "Contact button found, modal not opened";
  return "Contact button not found";
}

function setActionButtonsDisabled(disabled) {
  els.getDetails.disabled = disabled;
  els.enrichCandidate.disabled = disabled;
}

async function postJson(path, body) {
  try {
    const base = getApiBase(els.apiBase.value);
    const url = new URL(path, base).toString();
    console.info("Sending API request", { path, base, url, body });
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const text = await response.text();
    let data = {};

    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: "The server returned an unexpected response." };
    }

    if (!response.ok) {
      console.error("API request failed", { url, status: response.status, data });
      const errorMsg = typeof data.detail === 'string' ? data.detail : (typeof data.error === 'string' ? data.error : "Request failed");
      return { error: errorMsg, status: response.status };
    }

    return data;
  } catch (error) {
    console.error("postJson error", {
      path,
      storedApiBase: els.apiBase.value,
      error: error?.message || error,
      stack: error?.stack
    });
    return { error: error?.message || "Unable to reach the backend." };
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
  const websiteDetails = result.enrichment?.website_details || [];
  const skills = profile.skills || [];
  const warning = readableWarning(profile.model_warning);

  if (!profile.name && !profile.title && !skills.length && !emails.length && !phones.length && !websites.length) {
    showEmptyState(element, "No profile details were returned from the backend.");
    return;
  }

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

      ${websiteDetailCards(websiteDetails)}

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

function showEnrichmentResult(element, result) {
  if (result.error) {
    showError(element, result.error);
    return;
  }

  const score = result.match_score ?? "—";
  const confidence = result.confidence || "medium";
  const strengths = result.strengths || [];
  const gaps = result.gaps || [];
  const evidence = result.evidence || [];
  const nextSteps = result.recommended_next_steps || [];
  const sources = result.sources || [];
  const postsAnalysis = result.posts_analysis || {};

  element.classList.remove("empty", "json-result");
  element.innerHTML = `
    <article class="profile-card">
      <div class="profile-head">
        <div>
          <h2>${escapeHtml(result.candidate_name || "Candidate intelligence")}</h2>
          <p>${escapeHtml(result.summary || "Candidate assessment")}</p>
        </div>
        <span class="badge ${confidence === "high" ? "good" : confidence === "low" ? "warn" : "neutral"}">${escapeHtml(String(score))}/100</span>
      </div>

      <section class="section-block">
        <h3>Confidence</h3>
        <p>${escapeHtml(String(confidence).toUpperCase())}</p>
      </section>

      <section class="section-block">
        <h3>Strengths</h3>
        ${listItems(strengths)}
      </section>

      <section class="section-block">
        <h3>Gaps</h3>
        ${listItems(gaps)}
      </section>

      <section class="section-block">
        <h3>Evidence</h3>
        ${listItems(evidence)}
      </section>

      <section class="section-block">
        <h3>Recommended next steps</h3>
        ${listItems(nextSteps)}
      </section>

      ${postsAnalysis.post_count ? `
      <section class="section-block">
        <h3>Recent posts</h3>
        <p><strong>Posts found:</strong> ${postsAnalysis.post_count}</p>
        <p><strong>Engagement:</strong> ${escapeHtml(String(postsAnalysis.engagement_level || "unknown").toUpperCase())}</p>
        ${postsAnalysis.key_topics && postsAnalysis.key_topics.length ? `<p><strong>Topics:</strong> ${escapeHtml(postsAnalysis.key_topics.join(", "))}</p>` : ""}
        ${postsAnalysis.demonstrated_expertise && postsAnalysis.demonstrated_expertise.length ? `<p><strong>Expertise:</strong> ${escapeHtml(postsAnalysis.demonstrated_expertise.join(", "))}</p>` : ""}
        <p><em>${escapeHtml(postsAnalysis.insight_summary || "")}</em></p>
      </section>
      ` : ""}

      ${sources.length ? `<section class="section-block"><h3>Sources</h3><div class="chips">${sources.map((source) => `<span>${escapeHtml(source.title || source.source_type || "Source")}</span>`).join("")}</div></section>` : ""}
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

function showOutreachResult(element, result) {
  if (result.error) {
    showError(element, result.error);
    return;
  }

  const subject = String(result.subject || "").trim();
  const message = String(result.message || "").trim();
  if (!subject && !message) {
    showEmptyState(element, "The backend returned an empty outreach draft.");
    return;
  }

  element.classList.remove("empty", "json-result");
  element.innerHTML = `
    <article class="profile-card outreach-draft">
      <section class="section-block">
        <h3>${escapeHtml(result.channel || els.outreachChannel.value)} opener</h3>
        <strong>${escapeHtml(subject || "Outreach draft")}</strong>
      </section>
      <section class="section-block">
        <h3>Message</h3>
        <p class="draft-message">${escapeHtml(message)}</p>
      </section>
      ${result.tone_notes ? `<div class="notice">${escapeHtml(result.tone_notes)}</div>` : ""}
      <button class="primary copy-outreach" type="button">Copy message</button>
    </article>
  `;

  element.querySelector(".copy-outreach").addEventListener("click", async (event) => {
    const text = [subject, message].filter(Boolean).join("\n\n");
    try {
      await navigator.clipboard.writeText(text);
      event.currentTarget.textContent = "Copied";
      setStatus("Outreach copied", "success");
      setTimeout(() => { event.currentTarget.textContent = "Copy message"; }, 1500);
    } catch {
      setStatus("Could not copy outreach", "error");
    }
  });
}

function showError(element, message) {
  element.classList.remove("empty", "json-result");
  element.innerHTML = `<div class="error-state"><strong>Request failed</strong><p>${escapeHtml(String(message))}</p></div>`;
}

function showEmptyState(element, message) {
  element.classList.remove("json-result");
  element.classList.add("empty");
  element.innerHTML = `<div class="empty-state">${escapeHtml(message)}</div>`;
}

function listItems(items) {
  const cleanItems = (items || []).filter(Boolean);
  if (!cleanItems.length) {
    return `<div class="empty-state">None identified.</div>`;
  }

  return `
    <div class="section-block compact">
      ${cleanItems.map((item) => `<p>• ${escapeHtml(item)}</p>`).join("")}
    </div>
  `;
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

function websiteDetailCards(details) {
  const fetched = (details || []).filter((site) => site?.status === "fetched");
  if (!fetched.length) return "";

  return `
    <section class="section-block">
      <h3>Public website details</h3>
      ${fetched.map((site) => `
        <div class="website-detail">
          <strong>${escapeHtml(site.title || site.url || "Website")}</strong>
          ${site.description ? `<p>${escapeHtml(site.description)}</p>` : ""}
          ${!site.description && site.excerpt ? `<p>${escapeHtml(site.excerpt)}</p>` : ""}
          <small>${escapeHtml(site.url || "")}</small>
        </div>
      `).join("")}
    </section>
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

function setStatus(message, tone = "info") {
  els.status.textContent = message;
  els.statusBanner.className = `status-banner ${tone}`;
}
