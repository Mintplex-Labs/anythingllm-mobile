/**
 * Pairing links from an AnythingLLM desktop or server instance, as drawn in its "connect mobile" QR code.
 * Shared by the in-app QR scanner and the `anythingllm://connect` deep link so both reach the same
 * verify step with the same validation.
 *
 * Two formats are accepted:
 *
 *   http(s)://<host>:<port>/api/mobile?t=<registration token>
 *     The original format. Only the in-app scanner can read it; the phone camera opens it in a browser.
 *
 *   anythingllm://connect?url=<url-encoded original format>
 *     The deep link format. The phone camera hands it to the app, and the in-app scanner reads it too.
 */

export type ConnectionLink = {
    /** The instance's mobile api address, without the registration token. eg: http://192.168.1.20:3001/api/mobile */
    connectionUrl: string;
    /** Temporary token the instance issued for this pairing. */
    registrationToken: string;
    /** Host (and port) to show the user before anything is sent to it. */
    host: string;
};

const CONNECT_DEEP_LINK = /^anythingllm:\/\/\/?connect\/?(?:\?([^#]*))?/i;

/** Parse the original `http(s)://<host>/api/mobile?t=<token>` address. */
function parseConnectionUrl(raw: string): ConnectionLink | null {
    let url: URL;
    try {
        url = new URL(raw.trim());
    } catch {
        return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname) return null;
    if (url.pathname.replace(/\/+$/, '') !== '/api/mobile') return null;
    const registrationToken = url.searchParams.get('t');
    if (!registrationToken) return null;
    url.searchParams.delete('t'); // the registration token is passed separately and never stored
    return { connectionUrl: url.toString(), registrationToken, host: url.host };
}

/** The `url` parameter of an `anythingllm://connect?url=...` link, decoded. Null when the link is not one. */
function connectDeepLinkTarget(raw: string): string | null {
    const match = raw.trim().match(CONNECT_DEEP_LINK);
    if (!match) return null;
    for (const pair of (match[1] ?? '').split('&')) {
        const [key, ...rest] = pair.split('=');
        if (key !== 'url') continue;
        try {
            return decodeURIComponent(rest.join('='));
        } catch {
            return '';
        }
    }
    return '';
}

/** True when the text is an `anythingllm://connect` link, valid or not. */
export function isConnectDeepLink(raw: string | null | undefined): boolean {
    return !!raw && CONNECT_DEEP_LINK.test(raw.trim());
}

/** Read a scanned QR code or deep link in either pairing format. Null when it is neither, or is incomplete. */
export function parseConnectionLink(raw: string | null | undefined): ConnectionLink | null {
    if (!raw) return null;
    const target = connectDeepLinkTarget(raw);
    if (target !== null) return target ? parseConnectionUrl(target) : null;
    return parseConnectionUrl(raw);
}
