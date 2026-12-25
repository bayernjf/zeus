/**
 * Per-id DOM element types for the scheduled console (from its HTML markup).
 * Literal overloads let the script call document.getElementById('...') directly
 * with real element types instead of inline JSDoc casts on every call.
 */
interface Document {
  getElementById(id: 'auth'): HTMLElement;
  getElementById(id: 'auth-save'): HTMLButtonElement;
  getElementById(id: 'auth-title'): HTMLElement;
  getElementById(id: 'auth-token'): HTMLInputElement;
  getElementById(id: 'confirm'): HTMLElement;
  getElementById(id: 'confirm-body'): HTMLElement;
  getElementById(id: 'confirm-cancel'): HTMLButtonElement;
  getElementById(id: 'confirm-ok'): HTMLButtonElement;
  getElementById(id: 'confirm-title'): HTMLElement;
  getElementById(id: 'e-cancel'): HTMLButtonElement;
  getElementById(id: 'e-daily'): HTMLButtonElement;
  getElementById(id: 'e-error'): HTMLElement;
  getElementById(id: 'e-event'): HTMLSelectElement;
  getElementById(id: 'e-event-field'): HTMLElement;
  getElementById(id: 'e-event-hint'): HTMLElement;
  getElementById(id: 'e-group'): HTMLInputElement;
  getElementById(id: 'e-heading'): HTMLElement;
  getElementById(id: 'e-holidays'): HTMLInputElement;
  getElementById(id: 'e-name'): HTMLInputElement;
  getElementById(id: 'e-nl'): HTMLInputElement;
  getElementById(id: 'e-nl-parse'): HTMLButtonElement;
  getElementById(id: 'e-prompt'): HTMLTextAreaElement;
  getElementById(id: 'e-runtime'): HTMLSelectElement;
  getElementById(id: 'e-save'): HTMLButtonElement;
  getElementById(id: 'e-tags'): HTMLInputElement;
  getElementById(id: 'e-time'): HTMLInputElement;
  getElementById(id: 'e-trigger'): HTMLSelectElement;
  getElementById(id: 'e-tz'): HTMLSelectElement;
  getElementById(id: 'e-webhook-field'): HTMLElement;
  getElementById(id: 'e-webhook-url'): HTMLInputElement;
  getElementById(id: 'e-when'): HTMLElement;
  getElementById(id: 'editor'): HTMLElement;
  getElementById(id: 'empty'): HTMLElement;
  getElementById(id: 'filters'): HTMLElement;
  getElementById(id: 'group-chips'): HTMLElement;
  getElementById(id: 'h-body'): HTMLElement;
  getElementById(id: 'h-close'): HTMLButtonElement;
  getElementById(id: 'h-heading'): HTMLElement;
  getElementById(id: 'h-meta'): HTMLElement;
  getElementById(id: 'history'): HTMLElement;
  getElementById(id: 'list'): HTMLElement;
  getElementById(id: 'new-btn'): HTMLButtonElement;
  getElementById(id: 'no-match'): HTMLElement;
  getElementById(id: 'org-select'): HTMLSelectElement;
  getElementById(id: 'r-body'): HTMLElement;
  getElementById(id: 'r-close'): HTMLButtonElement;
  getElementById(id: 'r-copy'): HTMLButtonElement;
  getElementById(id: 'r-export'): HTMLButtonElement;
  getElementById(id: 'r-heading'): HTMLElement;
  getElementById(id: 'r-meta'): HTMLElement;
  getElementById(id: 'r-retry'): HTMLButtonElement;
  getElementById(id: 'result'): HTMLElement;
  getElementById(id: 'tag-chips'): HTMLElement;
  getElementById(id: 'toast'): HTMLElement;
  getElementById(id: 'token-btn'): HTMLButtonElement;
}
