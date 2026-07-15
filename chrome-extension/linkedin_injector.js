// Content script for LinkedIn - injects comment generation buttons on posts
console.log('LinkedIn comment injector content script loaded');

// Inject styles for the comment button
const style = document.createElement('style');
style.textContent = `
  .staffing-ai-post-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border: 1px solid #3b82f6;
    border-radius: 20px;
    background: #eff6ff;
    color: #1e40af;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    transition: all 140ms ease;
    margin-left: 8px;
  }

  .staffing-ai-post-action-slot {
    display: flex;
    justify-content: flex-end;
    padding: 6px 12px 8px;
  }
  
  .staffing-ai-post-btn:hover {
    background: #dbeafe;
    border-color: #1e3a8a;
  }
  
  .staffing-ai-modal-overlay {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background: rgba(0, 0, 0, 0.5);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 10000;
  }
  
  .staffing-ai-modal {
    position: relative;
    width: min(400px, calc(100vw - 32px));
    background: white;
    border-radius: 12px;
    padding: 20px;
    max-width: 400px;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
    max-height: 80vh;
    overflow-y: auto;
  }
  
  .staffing-ai-modal-header {
    font-size: 16px;
    font-weight: 700;
    margin-bottom: 12px;
    color: #111827;
  }
  
  .staffing-ai-comment-option {
    padding: 10px;
    margin-bottom: 8px;
    border: 1px solid #e5e7eb;
    border-radius: 8px;
    background: #fafbfc;
    cursor: pointer;
    transition: all 140ms ease;
  }
  
  .staffing-ai-comment-option:hover {
    background: #f3f4f6;
    border-color: #3b82f6;
  }
  
  .staffing-ai-comment-option p {
    margin: 0;
    font-size: 13px;
    color: #17202a;
    line-height: 1.4;
  }

  .staffing-ai-copy-hint {
    margin: -4px 0 12px;
    color: #6b7787;
    font-size: 12px;
  }
  
  .staffing-ai-comment-style {
    font-size: 11px;
    color: #6b7787;
    font-weight: 600;
    margin-bottom: 3px;
    text-transform: uppercase;
  }
  
  .staffing-ai-modal-close {
    position: absolute;
    top: 12px;
    right: 12px;
    border: 0;
    background: transparent;
    color: #6b7787;
    cursor: pointer;
    font-size: 18px;
    padding: 0;
    width: 28px;
    height: 28px;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  
  .staffing-ai-loading {
    text-align: center;
    padding: 20px;
    color: #6b7787;
    font-size: 13px;
  }
`;
document.head.appendChild(style);

// Listen for messages from popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'injectCommentButtons') {
    injectCommentButtons();
    sendResponse({ success: true });
  }
});

// Inject comment buttons on page load and mutations
function injectCommentButtons() {
  const handledPosts = new Set();
  const nativeCommentButtons = Array.from(document.querySelectorAll([
    'button',
    '[role="button"]',
    '[aria-label*="comment" i]',
    '[title*="comment" i]',
    '[data-view-name*="comment" i]',
    'input[placeholder*="comment" i]',
    'textarea[placeholder*="comment" i]',
    '[contenteditable="true"][aria-label*="comment" i]'
  ].join(','))).filter(isCommentAnchor);
  findCommentTextAnchors().forEach((anchor) => nativeCommentButtons.push(anchor));

  nativeCommentButtons.forEach((nativeCommentButton) => {
    const post = findPost(nativeCommentButton);
    if (!post || handledPosts.has(post) || post.querySelector('.staffing-ai-post-btn')) return;
    handledPosts.add(post);

    const postText = extractPostText(post);
    if (!postText) return;

    const btn = document.createElement('button');
    btn.className = 'staffing-ai-post-btn';
    btn.textContent = 'Generate comment';
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Generate comment suggestions for this post');
    
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      showCommentModal(extractPostText(post), extractPostImages(post));
    });
    
    mountPostButton(post, nativeCommentButton, btn);
  });

  document.querySelectorAll([
    '[data-view-name="feed-item"]',
    '[data-feed-item-id]',
    '[data-id^="urn:li:activity:"]',
    '[data-urn^="urn:li:activity:"]',
    '.feed-shared-update-v2',
    '.fie-impression-container'
  ].join(',')).forEach((post) => {
    if (handledPosts.has(post) || post.querySelector('.staffing-ai-post-btn')) return;
    const postText = extractPostText(post);
    if (!postText) return;

    const btn = document.createElement('button');
    btn.className = 'staffing-ai-post-btn';
    btn.textContent = 'Generate comment';
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Generate comment suggestions for this post');
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      showCommentModal(extractPostText(post), extractPostImages(post));
    });
    mountPostButton(post, null, btn);
  });
}

function isCommentAnchor(node) {
  if (node.classList.contains('staffing-ai-post-btn')) return false;
  const label = [
    node.getAttribute('aria-label'),
    node.getAttribute('title'),
    node.innerText,
    node.textContent
  ]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const viewName = node.getAttribute('data-view-name') || '';
  const placeholder = node.getAttribute('placeholder') || '';
  return /\b(comment|add a comment)\b/i.test(`${label} ${viewName} ${placeholder}`);
}

function findPost(node) {
  const selector = [
    '[data-feed-item-id]',
    '[data-id^="urn:li:activity:"]',
    '[data-urn^="urn:li:activity:"]',
    '[data-view-name="feed-item"]',
    '.feed-shared-update-v2',
    '.fie-impression-container',
    '[role="article"]'
  ].join(',');
  const selectedPost = node.closest(selector);
  if (selectedPost) return selectedPost;

  // LinkedIn's SDUI feed uses randomized classes and no stable post attributes.
  // Walk up from its visible comment composer until the surrounding post card is found.
  let current = node.parentElement;
  while (current && current !== document.body) {
    const text = normalizeNodeText(current.innerText || current.textContent || '');
    const rect = current.getBoundingClientRect();
    if (
      text.length >= 80 &&
      rect.width >= 300 &&
      rect.width <= 900 &&
      rect.height >= 180 &&
      current.querySelector('img, video, svg')
    ) {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

function findCommentTextAnchors() {
  const root = document.querySelector('[data-testid="mainFeed"]') ||
    document.querySelector('main') || document.body;
  const anchors = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let textNode;
  while ((textNode = walker.nextNode())) {
    const value = normalizeNodeText(textNode.nodeValue || '');
    if (/^add a comment(?:\.{3}|…)?$/i.test(value) && textNode.parentElement) {
      anchors.push(textNode.parentElement);
    }
  }
  return anchors;
}

function normalizeNodeText(value) {
  return value.replace(/\s+/g, ' ').trim();
}

function mountPostButton(post, commentAnchor, button) {
  const slot = document.createElement('div');
  slot.className = 'staffing-ai-post-action-slot';
  slot.appendChild(button);

  const composer = commentAnchor?.matches('input, textarea, [contenteditable="true"]')
    ? commentAnchor
    : post.querySelector([
        'input[placeholder*="comment" i]',
        'textarea[placeholder*="comment" i]',
        '[contenteditable="true"][aria-label*="comment" i]'
      ].join(','));
  if (composer) {
    const composerRow = composer.closest('form') || composer.parentElement;
    composerRow?.parentElement?.insertBefore(slot, composerRow);
    return;
  }

  post.appendChild(slot);
}

function extractPostText(post) {
  const textSelectors = [
    '[data-view-name="feed-full-text"]',
    '[class*="feed-shared-text"]',
    '.update-components-text',
    '.show-more-less-html'
  ];
  
  for (const selector of textSelectors) {
    const elem = post.querySelector(selector);
    if (elem) {
      const text = elem.innerText || elem.textContent;
      if (text && text.trim().length > 5) {
        return text.trim();
      }
    }
  }
  
  // Fallback: try to get all visible text from post
  const textContent = post.innerText || post.textContent;
  return textContent && textContent.trim().length > 10 ? textContent.trim().substring(0, 2000) : null;
}

function extractPostImages(post) {
  const images = [];
  const seen = new Set();
  const imgElements = post.querySelectorAll('img');
  
  imgElements.forEach((img) => {
    const src = img.getAttribute('src');
    const alt = img.getAttribute('alt');
    const rect = img.getBoundingClientRect();
    const looksLikePostMedia = rect.width >= 180 || rect.height >= 180;
    if (src && /^https:\/\//.test(src) && looksLikePostMedia && !seen.has(src)) {
      seen.add(src);
      images.push({ url: src, alt: (alt || '').trim().slice(0, 500) });
    }
  });
  
  return images;
}

function showCommentModal(postText, postImages) {
  // Create overlay
  const overlay = document.createElement('div');
  overlay.className = 'staffing-ai-modal-overlay';
  
  // Create modal
  const modal = document.createElement('div');
  modal.className = 'staffing-ai-modal';
  
  // Close button
  const closeBtn = document.createElement('button');
  closeBtn.className = 'staffing-ai-modal-close';
  closeBtn.innerHTML = '&times;';
  closeBtn.onclick = () => overlay.remove();
  
  modal.appendChild(closeBtn);
  
  // Header
  const header = document.createElement('div');
  header.className = 'staffing-ai-modal-header';
  header.textContent = 'Comment suggestions';
  modal.appendChild(header);

  const hint = document.createElement('div');
  hint.className = 'staffing-ai-copy-hint';
  hint.textContent = 'Click any suggestion to copy it.';
  modal.appendChild(hint);
  
  // Loading state
  const loadingDiv = document.createElement('div');
  loadingDiv.className = 'staffing-ai-loading';
  loadingDiv.textContent = 'Generating natural comments…';
  modal.appendChild(loadingDiv);
  
  overlay.appendChild(modal);
  document.body.appendChild(overlay);
  
  // Fetch comments from background/popup
  chrome.runtime.sendMessage(
    {
      action: 'generateComments',
      postText: postText,
      postImages: postImages
    },
    (response) => {
      if (response && response.comments && response.comments.length > 0) {
        loadingDiv.remove();
        if (response.persona_used) {
          hint.textContent = `Using: ${response.persona_used} · Click a suggestion to copy it.`;
        }
        response.comments.forEach((comment) => {
          const option = document.createElement('div');
          option.className = 'staffing-ai-comment-option';
          
          const style = document.createElement('div');
          style.className = 'staffing-ai-comment-style';
          style.textContent = comment.style;
          
          const text = document.createElement('p');
          text.textContent = comment.text;
          
          option.appendChild(style);
          option.appendChild(text);
          
          option.addEventListener('click', async () => {
            const copied = await copyToClipboard(comment.text);
            if (copied) {
              const originalText = text.textContent;
              text.textContent = '✓ Copied!';
              setTimeout(() => {
                text.textContent = originalText;
              }, 1500);
            }
          });
          
          modal.appendChild(option);
        });
      } else {
        loadingDiv.textContent = response?.error || 'Could not generate suggestions. Try again.';
      }
    }
  );
}

async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const copied = document.execCommand('copy');
      area.remove();
      return copied;
    } catch (fallbackError) {
      console.error('Failed to copy:', error, fallbackError);
      return false;
    }
  }
}

// Auto-inject on page load
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', injectCommentButtons);
} else {
  injectCommentButtons();
}

// Re-inject when page mutates (new posts loaded)
let injectionTimer;
const observer = new MutationObserver(() => {
  clearTimeout(injectionTimer);
  injectionTimer = setTimeout(injectCommentButtons, 150);
});

observer.observe(document.body, {
  childList: true,
  subtree: true
});
