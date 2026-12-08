export const ORTHO_ZOOM_LIMITS = {
  min: 0.28,
  max: 4.0,
} as const;

function isEditableElement(el: EventTarget | null | undefined): boolean {
  if (!el || typeof el !== 'object') return false;
  const candidate = el as { tagName?: unknown; isContentEditable?: unknown; contentEditable?: unknown };
  const tag = typeof candidate.tagName === 'string' ? candidate.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (candidate.isContentEditable === true) return true;
  return typeof candidate.contentEditable === 'string' && candidate.contentEditable.toLowerCase() === 'true';
}

/** Return true when keyboard focus or event target resides in a text/select input control. */
export function isEditableKeyboardTarget(event?: Pick<KeyboardEvent, 'target'> | null): boolean {
  if (isEditableElement(event?.target)) return true;
  if (typeof document !== 'undefined') {
    return isEditableElement(document.activeElement);
  }
  return false;
}

