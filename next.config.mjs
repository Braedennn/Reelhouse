const standaloneBuild = process.env.BUILD_STANDALONE === '1';
// The Android build is a static export: the APK serves the bundle from the
// WebView and talks to the hosts through the native HTTP plugin, so the
// API routes are not needed — but Next still refuses to export a project
// that defines them, so the Android build stages the app without them.
const androidBuild = process.env.BUILD_ANDROID === '1';
const development = process.env.NODE_ENV !== 'production';
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${development ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https: reelhouse:",
  "connect-src 'self' https: reelhouse: capacitor:",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "manifest-src 'self'",
].join('; ');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: standaloneBuild ? 'standalone' : androidBuild ? 'export' : undefined,
  distDir: standaloneBuild ? '.next-standalone' : androidBuild ? '.next-android' : '.next',
  ...(!androidBuild ? {
    async headers() {
      return [
        {
          source: '/:path*',
          headers: [
            { key: 'Content-Security-Policy', value: contentSecurityPolicy },
            { key: 'X-Content-Type-Options', value: 'nosniff' },
            { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
            { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          ],
        },
      ];
    },
  } : {}),
  images: {
    // Metahub already serves each size an app needs; routing art through a
    // server-side optimizer gains nothing here and adds a failure surface.
    unoptimized: true,
    formats: ['image/avif', 'image/webp'],
    deviceSizes: [640, 750, 828, 1080, 1200, 1920],
    imageSizes: [16, 32, 48, 64, 96, 128, 192, 256, 384],
    minimumCacheTTL: 3600,
    remotePatterns: [
      // Cinemeta artwork — posters, backdrops, logos and episode stills.
      { protocol: 'https', hostname: 'images.metahub.space', pathname: '/**' },
      { protocol: 'https', hostname: 'episodes.metahub.space', pathname: '/**' },
      // Internet Archive artwork and scrub frames.
      { protocol: 'https', hostname: 'archive.org', pathname: '/**' },
    ],
  },
};

export default nextConfig;
