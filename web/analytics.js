// Vercel Web Analytics injection module
// This module provides a simple function to inject Vercel Web Analytics
// into the page, following the vanilla JavaScript pattern used in the codebase.

export function injectAnalytics() {
  // Check if we're in a browser environment
  if (typeof window === 'undefined') return;

  // Initialize the queue if not already present
  if (!window.va) {
    window.va = function va(...params) {
      (window.vaq = window.vaq || []).push(params);
    };
  }

  // Avoid loading the script multiple times
  const scriptSrc = '/_vercel/insights/script.js';
  if (document.head.querySelector(`script[src*="${scriptSrc}"]`)) {
    return;
  }

  // Create and configure the script element
  const script = document.createElement('script');
  script.src = scriptSrc;
  script.defer = true;
  
  script.onerror = () => {
    console.log(
      `[Vercel Web Analytics] Failed to load script from ${scriptSrc}. Please check if any content blockers are enabled and try again.`
    );
  };

  // Inject the script into the page
  document.head.appendChild(script);
}
