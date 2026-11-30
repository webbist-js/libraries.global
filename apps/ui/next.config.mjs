import { fileURLToPath } from "node:url"

import { withSentryConfig } from "@sentry/nextjs/config"
import plugin from "next-intl/plugin"

import { env } from "./src/env.mjs"
import {
  buildSecurityHeaders,
  imageRemotePatterns,
} from "./src/lib/security-headers.mjs"

const withNextIntl = plugin("./src/lib/i18n.ts")

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Separate build output for a concurrent local beta/E2E preview.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  output: env.NEXT_OUTPUT,
  cacheMaxMemorySize: 50 * 1024 * 1024,
  // Docker pruning omits QA fixtures; CI separately checks the full test project.
  typescript: {
    tsconfigPath:
      env.NEXT_OUTPUT === "standalone"
        ? "tsconfig.production.json"
        : "tsconfig.json",
  },
  // Include shared workspace dependencies in the standalone Docker output.
  outputFileTracingRoot: fileURLToPath(new URL("../../", import.meta.url)),
  reactStrictMode: true,
  // The floating dev badge covers the phone account control; error overlays remain enabled.
  devIndicators: false,
  // Enable cacheComponents when caching strategy is introduced
  // cacheComponents: true,
  experimental: {
    ...(env.NEXT_OUTPUT === "standalone" && { isrFlushToDisk: false }),
    turbopackFileSystemCacheForDev: true,
  },
  reactCompiler: true,
  transpilePackages: ["@repo/design-system", "@repo/shared-data"],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: buildSecurityHeaders({
          // The Strapi admin embeds the site in its preview pane.
          strapiAdminOrigin: env.NEXT_PUBLIC_STRAPI_URL ?? env.STRAPI_URL,
          isProduction: env.NODE_ENV === "production",
        }),
      },
    ]
  },
  images: {
    // Be aware that Strapi has optimization on by default
    // Do not optimize all images by default.
    // This is because the optimization process can be slow and resource-intensive. Instead, only optimize images that are requested by the browser.
    unoptimized: true,

    // AVIF generally takes 20% longer to encode but it compresses 20% smaller compared to WebP.
    // This means that the first time an image is requested, it will typically be slower and then subsequent requests that are cached will be faster.
    formats: ["image/webp" /* 'image/avif' */],

    // The optimized image file will be served for subsequent requests until the expiration is reached.
    // When a request is made that matches a cached but expired file, the expired image is served stale immediately.
    // Then the image is optimized again in the background (also called revalidation) and saved to the cache with the new expiration date.
    minimumCacheTTL: 60 * 15, // 15 minutes - after this time, the image will be revalidated

    // You can configure deviceSizes or imageSizes to reduce the total number of possible generated images.
    // Please check: https://nextjs.org/docs/app/api-reference/components/image
    deviceSizes: [420, 768, 1024],

    // Only the Strapi hosts and the CDN hosts in IMAGE_REMOTE_HOSTS; never "*".
    remotePatterns: imageRemotePatterns({
      hosts: [
        env.STRAPI_URL ?? "http://127.0.0.1:1337",
        env.NEXT_PUBLIC_STRAPI_URL,
        env.IMAGE_REMOTE_HOSTS,
      ],
    }),
  },

  // Turbopack configuration (replaces webpack config)
  // Turbopack has built-in intelligent caching, so no manual cache configuration needed
  // Note: Custom webpack loaders/plugins are not supported in Turbopack
}

const withConfig = (() => {
  let config = withNextIntl(nextConfig)

  config = withSentryConfig(config, {
    // For all available options, see:
    // https://github.com/getsentry/sentry-webpack-plugin#options

    // Pass org, project and auth token to be able to upload source maps
    org: env.SENTRY_ORG,
    project: env.SENTRY_PROJECT,
    authToken: env.SENTRY_AUTH_TOKEN,

    // Only print logs for uploading source maps in CI
    silent: !process.env.CI,

    // For all available options, see:
    // https://docs.sentry.io/platforms/javascript/guides/nextjs/manual-setup/

    // Upload a larger set of source maps for prettier stack traces (increases build time)
    widenClientFileUpload: true,

    // Automatically annotate React components to show their full name in breadcrumbs and session replay
    webpack: {
      reactComponentAnnotation: { enabled: true },
      treeshake: { removeDebugLogging: true },
    },

    // Uncomment to route browser requests to Sentry through a Next.js rewrite to circumvent ad-blockers.
    // This can increase your server load as well as your hosting bill.
    // Note: Check that the configured route will not match with your Next.js middleware, otherwise reporting of client-
    // side errors will fail.
    // tunnelRoute: "/monitoring",

    // Hides source maps from generated client bundles
    hideSourceMaps: true,

    // sourcemaps: {
    //   // To disable sourcemap plugin, set this to true
    //   disable: true
    // }
  })

  return config
})()

export default withConfig
