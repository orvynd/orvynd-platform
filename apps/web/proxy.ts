import {
  localePreferenceCookie,
  localizePath,
  resolvePublishedLocale,
  resolveRequestLocale,
  stripLocalePrefix,
} from '@orvynd/i18n/routing';
import { NextResponse, type NextRequest } from 'next/server';

import { webLocalePublication } from './app/locale-publication';

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function safePathname(pathname: string): boolean {
  return (
    pathname.startsWith('/') && !pathname.startsWith('//') && !pathname.includes('\\') && !hasControlCharacter(pathname)
  );
}

function nextWithLocale(request: NextRequest, locale: ReturnType<typeof resolvePublishedLocale>) {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete('x-orvynd-locale');
  if (locale) {
    requestHeaders.set('x-orvynd-locale', locale);
  }
  return NextResponse.next({ request: { headers: requestHeaders } });
}

export function proxy(request: NextRequest): NextResponse {
  const pathname = request.nextUrl.pathname;
  if (!safePathname(pathname)) {
    return nextWithLocale(request, null);
  }

  const localized = stripLocalePrefix(pathname);
  if (localized.locale) {
    const publishedLocale = resolvePublishedLocale(localized.locale, webLocalePublication);
    if (!publishedLocale) {
      // The path has a supported locale shape but that locale is not
      // published. Rewrite to a deliberately unmatched internal path so
      // Next.js emits the branded global 404 at the original public URL.
      const requestHeaders = new Headers(request.headers);
      requestHeaders.delete('x-orvynd-locale');
      const notFoundUrl = request.nextUrl.clone();
      notFoundUrl.pathname = '/xx/__orvynd_unpublished_locale__';
      return NextResponse.rewrite(notFoundUrl, { request: { headers: requestHeaders } });
    }
    return nextWithLocale(request, publishedLocale);
  }
  if (/^\/[a-z]{2}(?:-[a-z0-9]{2,8})?(?:\/|$)/i.test(pathname)) {
    // Locale-shaped paths without a supported locale are left to the
    // filesystem so Next.js emits a real 404 instead of inventing a page.
    return nextWithLocale(request, null);
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return nextWithLocale(request, null);
  }

  const locale = resolveRequestLocale({
    cookie: request.cookies.get(localePreferenceCookie)?.value ?? null,
    acceptLanguage: request.headers.get('accept-language'),
    publication: webLocalePublication,
  });
  const redirectUrl = request.nextUrl.clone();
  redirectUrl.pathname = localizePath(locale, localized.pathname);

  const response = NextResponse.redirect(redirectUrl, 307);
  // The selected locale depends on Cookie and Accept-Language; a shared cache
  // must never replay one visitor's redirect to another visitor.
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('Vary', 'Cookie, Accept-Language');
  return response;
}

export const config = {
  matcher: ['/((?!api|_next|diagnostics|ui-preview|robots|sitemap|rss|.*\\..*).*)'],
};
