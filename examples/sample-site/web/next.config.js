/** @type {import('next').NextConfig} */
module.exports = {
  // Static export, like the TWA site: PHP (connector/) serves the API and the article pages.
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['journal-kit'],
  eslint: { ignoreDuringBuilds: true },
}
