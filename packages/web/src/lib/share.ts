/**
 * «Поделиться ссылкой»: Web Share API, иначе копирование в буфер обмена.
 * По http в локальной сети (телефон открыл адрес компьютера) оба API браузер может не дать —
 * тогда работает старый способ через выделение текста.
 */
export type ShareResult = 'shared' | 'copied' | 'failed' | 'cancelled';

function legacyCopy(text: string): boolean {
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.contentEditable = 'true';
    area.readOnly = false;
    area.style.position = 'fixed';
    area.style.top = '0';
    area.style.left = '0';
    area.style.fontSize = '16px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.focus();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export async function copyText(text: string): Promise<'copied' | 'failed'> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return 'copied';
    } catch {
      // ниже — запасной способ
    }
  }
  return legacyCopy(text) ? 'copied' : 'failed';
}

export async function shareLink(data: { title: string; text: string; url: string }): Promise<ShareResult> {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share(data);
      return 'shared';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
      // не вышло — пробуем скопировать
    }
  }
  return copyText(data.url);
}
