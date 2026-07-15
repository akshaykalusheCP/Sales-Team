chrome.runtime.onInstalled.addListener(() => {
  console.log('Staffing AI Agents installed. Press Ctrl+Shift+Y to open.');
});

chrome.action.onClicked.addListener(async (tab) => {
  try {
    await chrome.sidePanel.open({ tabId: tab.id });
    console.log('Side panel opened for tab:', tab.id);
  } catch (error) {
    console.error('Error opening side panel:', error);
  }
});

chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (request.action !== 'generateComments') return false;

  generateComments(request).then(sendResponse);
  return true;
});

async function generateComments({ postText, postImages = [] }) {
  try {
    const settings = await chrome.storage.sync.get({
      apiBase: 'http://localhost:8000',
      persona: '',
      commentRole: 'HR recruiter',
      commentGoal: 'build a genuine professional connection'
    });
    const base = new URL(settings.apiBase);
    if (!['http:', 'https:'].includes(base.protocol)) throw new Error('Invalid backend URL');

    const response = await fetch(new URL('/agents/suggest-comments', base).toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        post_text: postText,
        persona: settings.persona,
        role: settings.commentRole,
        goal: settings.commentGoal,
        post_images: postImages
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.detail || result.error || 'Request failed');
    return result;
  } catch (error) {
    console.error('Comment generation failed:', error);
    return { error: error.message || 'Unable to generate comments', comments: [] };
  }
}
