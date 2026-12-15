/**
 * Intuition – Platform detection (client only)
 */

/**
 * True in a phone or tablet browser that has no injected wallet provider,
 * i.e. where wallet requests must hand off to a separate wallet app.
 *
 * Wallet in-app browsers inject a provider and prompt in place, and desktop
 * wallets prompt in an extension or via QR code.
 */
export function isMobileBrowserWithoutWallet(): boolean {
  if (typeof window === "undefined") return false;

  const ua = navigator.userAgent;
  const isMobile =
    /Android|iPhone|iPad|iPod/i.test(ua) ||
    // iPadOS reports a desktop user agent
    (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);

  const hasInjectedProvider = "ethereum" in window && Boolean(window.ethereum);

  return isMobile && !hasInjectedProvider;
}

/**
 * True inside a wallet's in-app browser on a phone or tablet: a mobile
 * browser where the wallet has injected its provider into the page.
 */
export function isMobileWalletBrowser(): boolean {
  if (typeof window === "undefined") return false;

  const ua = navigator.userAgent;
  const isMobile =
    /Android|iPhone|iPad|iPod/i.test(ua) ||
    (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);

  return isMobile && "ethereum" in window && Boolean(window.ethereum);
}
