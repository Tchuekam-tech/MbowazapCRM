import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  // Explicitly bypass session proxy for health checks, public
  // Click-to-WhatsApp growth links (/go/*), legal/SEO routes, cron endpoints
  // (protected by x-cron-secret), and MboWazap bot-to-CRM HMAC endpoints.
  if (
    pathname.startsWith('/_next/') ||
    pathname === '/api/health' ||
    pathname === '/api/videos/upload' ||
    pathname === '/api/whatsapp/webhook' ||
    pathname.startsWith('/api/v1/') ||
    pathname === '/api/mbowazap/events' ||
    pathname.startsWith('/api/mbowazap/media') ||
    pathname.startsWith('/go/') ||
    pathname.startsWith('/pwa-icon/') ||
    pathname === '/icon' ||
    pathname === '/apple-icon' ||
    pathname === '/manifest.webmanifest' ||
    pathname === '/robots.txt' ||
    pathname === '/sitemap.xml' ||
    pathname === '/privacy' ||
    pathname === '/terms' ||
    pathname === '/data-deletion' ||
    pathname === '/api/cron/tick' ||
    pathname === '/api/marketing/sequences/cron' ||
    pathname === '/api/whatsapp/broadcast/cron' ||
    pathname === '/api/automations/cron' ||
    pathname === '/api/flows/cron'
  ) {
    return NextResponse.next()
  }

  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const { data: { user } } = await supabase.auth.getUser()

  // getUser() transparently refreshes an expired access token, which
  // ROTATES the refresh token and writes the new cookies onto
  // `supabaseResponse` via setAll() above. Copy the refreshed cookies onto
  // whatever redirect/JSON response we return so the browser never replays
  // a consumed refresh token (issue #288).
  const withRefreshedCookies = <T extends NextResponse>(response: T): T => {
    supabaseResponse.cookies.getAll().forEach((cookie) => {
      response.cookies.set(cookie)
    })
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  }

  // Auth pages - redirect to dashboard if already logged in.
  if (user && (
    request.nextUrl.pathname === '/login' ||
    request.nextUrl.pathname === '/signup' ||
    request.nextUrl.pathname === '/forgot-password'
  )) {
    const url = request.nextUrl.clone()
    const inviteToken = request.nextUrl.searchParams.get('invite')
    if (
      inviteToken &&
      (request.nextUrl.pathname === '/login' ||
        request.nextUrl.pathname === '/signup')
    ) {
      url.pathname = `/join/${encodeURIComponent(inviteToken)}`
      url.search = ''
    } else {
      url.pathname = '/dashboard'
      url.search = ''
    }
    return withRefreshedCookies(NextResponse.redirect(url))
  }

  // Protected pages - redirect to login if not authenticated
  const protectedPaths = [
    '/dashboard',
    '/inbox',
    '/notifications',
    '/contacts',
    '/pipelines',
    '/broadcasts',
    '/marketing',
    '/videos',
    '/jarvis',
    '/automations',
    '/flows',
    '/agents',
    '/settings',
  ]
  if (!user && protectedPaths.some(path => request.nextUrl.pathname.startsWith(path))) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return withRefreshedCookies(NextResponse.redirect(url))
  }

  // API routes that need auth (not webhooks, health check, or HMAC bot ingestion)
  if (
    !user &&
    ((pathname.startsWith('/api/whatsapp/') && pathname !== '/api/whatsapp/webhook') ||
      (pathname.startsWith('/api/mbowazap/') &&
        pathname !== '/api/mbowazap/events' &&
        !pathname.startsWith('/api/mbowazap/media')))
  ) {
    return withRefreshedCookies(
      NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    )
  }

  if (protectedPaths.some((path) => pathname.startsWith(path))) {
    supabaseResponse.headers.set('Cache-Control', 'private, no-store')
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    '/((?!_next/|favicon.ico|icon|apple-icon|manifest\\.webmanifest|robots\\.txt|sitemap\\.xml|privacy|terms|data-deletion|pwa-icon/|api/health|api/videos/upload|api/mbowazap/events|api/mbowazap/media|api/cron/tick|api/marketing/sequences/cron|api/whatsapp/broadcast/cron|api/automations/cron|api/flows/cron|go/|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
