import { useEffect } from 'react';

let activeLockCount = 0;
let isLockApplied = false;
let pendingUnlockScheduled = false;
let lockedScrollX = 0;
let lockedScrollY = 0;
let lastTouchY = 0;

function isScrollableElement(el: HTMLElement): boolean {
  if (el.scrollHeight <= el.clientHeight + 1) return false;
  const style = window.getComputedStyle(el);
  return (
    style.overflowY === 'auto' ||
    style.overflowY === 'scroll' ||
    style.overflowY === 'overlay'
  );
}

function findScrollableAncestor(target: EventTarget | null): HTMLElement | null {
  let el = target instanceof HTMLElement ? target : target instanceof Node ? target.parentElement : null;
  while (el && el !== document.body && el !== document.documentElement) {
    if (isScrollableElement(el)) return el;
    el = el.parentElement;
  }
  return null;
}

function canScrollInDirection(el: HTMLElement, deltaY: number): boolean {
  if (deltaY < 0) return el.scrollTop > 0;
  if (deltaY > 0) return el.scrollTop + el.clientHeight < el.scrollHeight - 1;
  return true;
}

function handleWheel(e: WheelEvent): void {
  const scroller = findScrollableAncestor(e.target);
  if (!scroller || !canScrollInDirection(scroller, e.deltaY)) {
    e.preventDefault();
  }
}

function handleTouchStart(e: TouchEvent): void {
  if (e.touches.length === 1) {
    lastTouchY = e.touches[0].clientY;
  }
}

function handleTouchMove(e: TouchEvent): void {
  if (e.touches.length !== 1) return;
  const currentY = e.touches[0].clientY;
  const deltaY = lastTouchY - currentY;
  lastTouchY = currentY;

  const scroller = findScrollableAncestor(e.target);
  if (!scroller || !canScrollInDirection(scroller, deltaY)) {
    e.preventDefault();
  }
}

const SCROLL_KEYS = new Set([
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
  'ArrowUp',
  'ArrowDown',
]);

function handleKeyDown(e: KeyboardEvent): void {
  if (!SCROLL_KEYS.has(e.key)) return;
  const target = e.target as HTMLElement | null;
  if (
    target &&
    (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable)
  ) {
    return;
  }
  if (findScrollableAncestor(target)) return;
  e.preventDefault();
}

function handleWindowScroll(): void {
  if (window.scrollX !== lockedScrollX || window.scrollY !== lockedScrollY) {
    window.scrollTo(lockedScrollX, lockedScrollY);
  }
}

function applyScrollLock(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (isLockApplied) return;

  lockedScrollX = window.scrollX;
  lockedScrollY = window.scrollY;

  window.addEventListener('wheel', handleWheel, { passive: false, capture: true });
  window.addEventListener('touchstart', handleTouchStart, { passive: true, capture: true });
  window.addEventListener('touchmove', handleTouchMove, { passive: false, capture: true });
  window.addEventListener('keydown', handleKeyDown, { capture: true });
  window.addEventListener('scroll', handleWindowScroll, { passive: true });
  isLockApplied = true;
}

function restoreScrollLock(): void {
  if (typeof window === 'undefined') return;
  if (!isLockApplied) return;

  window.removeEventListener('wheel', handleWheel, { capture: true });
  window.removeEventListener('touchstart', handleTouchStart, { capture: true });
  window.removeEventListener('touchmove', handleTouchMove, { capture: true });
  window.removeEventListener('keydown', handleKeyDown, { capture: true });
  window.removeEventListener('scroll', handleWindowScroll);
  isLockApplied = false;
}

function lockScroll(): void {
  activeLockCount += 1;
  applyScrollLock();
}

function unlockScroll(): void {
  if (activeLockCount <= 0) {
    activeLockCount = 0;
  } else {
    activeLockCount -= 1;
  }
  if (activeLockCount === 0 && !pendingUnlockScheduled) {
    pendingUnlockScheduled = true;
    queueMicrotask(() => {
      pendingUnlockScheduled = false;
      if (activeLockCount === 0) {
        restoreScrollLock();
      }
    });
  }
}

export function useBodyScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked) return;
    lockScroll();
    return () => {
      unlockScroll();
    };
  }, [locked]);
}
