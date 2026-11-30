import { useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { useUIStore } from '@/store/useUIStore';
import { usePlayerStore } from '@/store/usePlayerStore';

type Dir = 'left' | 'right' | 'up' | 'down';
const FOCUSABLE = 'a[href],button:not([disabled]),[role="button"],[tabindex="0"],input:not([type="hidden"]),select,textarea,summary';

/** Todo lo que se puede elegir con el mando, también lo que queda fuera de la pantalla (si no, al llegar abajo no se
 *  podía bajar más). Si hay una ventana abierta (guía, menú «Más»), solo lo de esa ventana. */
function focusables(): HTMLElement[] {
  const modals = document.querySelectorAll<HTMLElement>('[aria-modal="true"]');
  const scope: ParentNode = modals.length ? modals[modals.length - 1] : document;
  return Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(el => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  });
}
const onScreen = (r: DOMRect) => r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;

/** Contenedor con desplazamiento vertical más cercano (la página o el menú lateral), si lo hay. */
function scrollerOf(el: Element | null): HTMLElement | null {
  for (let n = el?.parentElement; n; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 2) return n;
  }
  return null;
}

/** Foco por cercanía en la dirección pedida: para moverse por las tarjetas con flechas o con un mando. */
function moveFocus(dir: Dir) {
  const cur = document.activeElement as HTMLElement | null;
  const all = focusables();
  if (!all.length) return;
  if (!cur || cur === document.body || !all.includes(cur)) {
    const first = all.find(e => e.closest('main') && onScreen(e.getBoundingClientRect())) ?? all.find(e => onScreen(e.getBoundingClientRect())) ?? all[0];
    first.focus(); first.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return;
  }
  const a = cur.getBoundingClientRect();
  const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  const vertical = dir === 'up' || dir === 'down';
  // el elegido se quedó fuera de la pantalla (se desplazó la página): se sigue desde lo primero que se ve
  if (vertical && !onScreen(a)) {
    const box = scrollerOf(cur), br = box?.getBoundingClientRect();
    const seen = all.filter(e => { const r = e.getBoundingClientRect(); return br ? r.top >= br.top && r.bottom <= br.bottom && box!.contains(e) : onScreen(r); });
    const pick = seen.sort((x, y) => dir === 'down' ? x.getBoundingClientRect().top - y.getBoundingClientRect().top : y.getBoundingClientRect().bottom - x.getBoundingClientRect().bottom)[0];
    if (pick) { pick.focus({ preventScroll: true }); return; }
  }
  // arriba/abajo no cambian de zona (página ↔ menú lateral): eso es con izquierda/derecha. Solo si en la página no
  // queda nada más arriba, se sube a la barra de búsqueda (y de ella se baja a la página).
  const zone = (el: Element) => el.closest('main') ? 'main' : el.closest('header') ? 'header' : el.closest('.app-sidebar') ? 'side' : 'other';
  const myZone = zone(cur);
  const nearest = (accept: (el: HTMLElement) => boolean) => {
    let found: HTMLElement | null = null, bestScore = Infinity;
    const scored: [HTMLElement, number][] = [];
    for (const el of all) {
      if (el === cur || el.contains(cur) || cur.contains(el) || !accept(el)) continue;
      const b = el.getBoundingClientRect();
      const bx = b.left + b.width / 2, by = b.top + b.height / 2;
      const dx = bx - ax, dy = by - ay;
      const ok = dir === 'right' ? dx > 4 : dir === 'left' ? dx < -4 : dir === 'down' ? dy > 4 : dy < -4;
      if (!ok) continue;
      // distancias entre bordes (no entre centros): así un botón cercano gana a una fila ancha más lejana
      const gapAlong = dir === 'down' ? b.top - a.bottom : dir === 'up' ? a.top - b.bottom : dir === 'right' ? b.left - a.right : a.left - b.right;
      const along = Math.max(0, gapAlong) + (vertical ? Math.abs(dy) : Math.abs(dx)) * 0.1;
      const across = vertical ? Math.max(0, Math.max(a.left, b.left) - Math.min(a.right, b.right)) : Math.max(0, Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom));
      const score = along + across * 1.5;   // prefiere lo que está en línea recta
      if (score < bestScore) { bestScore = score; found = el; }
      scored.push([el, score]);
    }
    // al subir o bajar, la fila entera (p. ej. un enlace) antes que un icono pequeño que va dentro de ella
    if (found && vertical) { const box = scored.find(([el, sc]) => el !== found && el.contains(found!) && sc <= bestScore + 16); if (box) found = box[0]; }
    return found;
  };
  let best = !vertical || myZone === 'other' ? nearest(() => true) : nearest(el => zone(el) === myZone);
  const box = scrollerOf(cur);
  const canScroll = !!box && (dir === 'down' ? box.scrollTop + box.clientHeight < box.scrollHeight - 2 : box.scrollTop > 0);
  if (!best && myZone === 'main' && dir === 'up' && !canScroll) best = nearest(el => zone(el) === 'header');
  if (!best && myZone === 'header' && dir === 'down') { best = nearest(el => zone(el) === 'main' && onScreen(el.getBoundingClientRect())); if (best) { best.focus({ preventScroll: true }); return; } }
  // lo siguiente está lejos (o no hay nada más): primero se desplaza para que se lea lo que hay en medio
  if (vertical && box) {
    const step = Math.round(box.clientHeight * 0.6);
    const far = !best || Math.abs(best.getBoundingClientRect().top - a.top) > box.clientHeight;
    if (far && canScroll) { box.scrollBy({ top: dir === 'down' ? step : -step, behavior: 'smooth' }); return; }
  }
  if (best) {
    best.focus({ preventScroll: true });
    const r = best.getBoundingClientRect(), br = scrollerOf(best)?.getBoundingClientRect();
    // si no se ve entero, queda hacia el centro, para ver también lo que viene después
    const fully = br ? r.top >= br.top && r.bottom <= br.bottom : r.top >= 0 && r.bottom <= innerHeight;
    best.scrollIntoView({ block: fully ? 'nearest' : 'center', inline: 'nearest', behavior: 'smooth' });
  }
}

/**
 * Teclado y mando (para usar TOPOTV desde el sofá con el PC en la tele):
 *  «/» o Ctrl+K buscar · Esc cierra el reproductor o vuelve atrás · flechas (con mando o modo TV) para moverse.
 *  Mando: cruceta o palanca mueve, A elige, B vuelve, Y busca.
 */
export function InputControls() {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const typing = (t: EventTarget | null) => { const el = t as HTMLElement | null; return !!el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable); };
    const back = () => {
      if (usePlayerStore.getState().status !== 'idle') { usePlayerStore.getState().stop(); return; }
      if (location.pathname !== '/') navigate(-1);
    };
    const map: Record<string, Dir> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
    const padOn = () => document.documentElement.classList.contains('tv-mode') || document.documentElement.dataset.pad === '1';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { if (typing(e.target)) (e.target as HTMLElement).blur(); else back(); return; }
      // con el mando, una casilla de texto no atrapa el foco: arriba/abajo salen siempre; izquierda/derecha, cuando
      // el cursor ya está al principio/al final (antes se quedaba atascado en «Buscar categoría»)
      if (padOn() && map[e.key] && e.target instanceof HTMLInputElement && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        const inp = e.target, len = inp.value.length;
        let caretStart = true, caretEnd = true;
        try { caretStart = inp.selectionStart === 0 && inp.selectionEnd === 0; caretEnd = inp.selectionStart === len; } catch { /* tipos sin cursor */ }
        const leave = e.key === 'ArrowUp' || e.key === 'ArrowDown' || (e.key === 'ArrowLeft' && caretStart) || (e.key === 'ArrowRight' && caretEnd);
        if (leave) { e.preventDefault(); moveFocus(map[e.key]); }
        return;
      }
      if (typing(e.target) || e.altKey || e.metaKey) return;
      if ((e.key === '/' && !e.ctrlKey) || (e.ctrlKey && e.key.toLowerCase() === 'k')) { e.preventDefault(); navigate('/search'); return; }
      if (padOn() && map[e.key] && !e.ctrlKey && !e.shiftKey) {
        const t = e.target as HTMLElement;
        if (t.tagName === 'VIDEO') return;
        e.preventDefault(); moveFocus(map[e.key]);
      }
    };
    window.addEventListener('keydown', onKey);

    // Android: el botón atrás cierra lo que esté abierto (guía, reproductor), luego vuelve a la pantalla anterior y, en Inicio, sale
    let cancelled = false;
    let backHandle: { remove: () => Promise<void> } | null = null;
    if (Capacitor.isNativePlatform()) {
      void CapApp.addListener('backButton', () => {
        if (useUIStore.getState().onboardingOpen) { useUIStore.getState().setOnboardingOpen(false); return; }
        if (useUIStore.getState().moreOpen) { useUIStore.getState().setMoreOpen(false); return; }
        if (usePlayerStore.getState().status !== 'idle') { usePlayerStore.getState().stop(); return; }
        if (window.location.pathname !== '/') navigate(-1);
        else void CapApp.exitApp();
      }).then(h => { if (cancelled) void h.remove(); else backHandle = h; });
    }

    // Mando (Gamepad API): sondeo ligero solo mientras hay uno conectado
    let raf = 0, last = 0, prevA = false, prevB = false, prevY = false;
    const loop = () => {
      const pad = Array.from(navigator.getGamepads?.() ?? []).find(Boolean);
      if (pad) {
        document.documentElement.dataset.pad = '1';
        const now = performance.now();
        const ax = pad.axes[0] ?? 0, ay = pad.axes[1] ?? 0;
        let dir: Dir | null = null;
        if (pad.buttons[14]?.pressed || ax < -0.6) dir = 'left';
        else if (pad.buttons[15]?.pressed || ax > 0.6) dir = 'right';
        else if (pad.buttons[12]?.pressed || ay < -0.6) dir = 'up';
        else if (pad.buttons[13]?.pressed || ay > 0.6) dir = 'down';
        if (dir && now - last > 180) { last = now; moveFocus(dir); }
        const a = !!pad.buttons[0]?.pressed, b = !!pad.buttons[1]?.pressed, y = !!pad.buttons[3]?.pressed;
        if (a && !prevA) (document.activeElement as HTMLElement | null)?.click();
        if (b && !prevB) back();
        if (y && !prevY) navigate('/search');
        prevA = a; prevB = b; prevY = y;
      }
      raf = requestAnimationFrame(loop);
    };
    const start = () => { if (!raf) raf = requestAnimationFrame(loop); };
    const stop = () => { cancelAnimationFrame(raf); raf = 0; delete document.documentElement.dataset.pad; };
    window.addEventListener('gamepadconnected', start);
    window.addEventListener('gamepaddisconnected', stop);
    if (Array.from(navigator.getGamepads?.() ?? []).some(Boolean)) start();
    return () => { cancelled = true; void backHandle?.remove(); window.removeEventListener('keydown', onKey); window.removeEventListener('gamepadconnected', start); window.removeEventListener('gamepaddisconnected', stop); stop(); };
  }, [navigate, location.pathname]);
  return null;
}
