import type { NextConfig } from 'next';

// GitHub Pages serves the site under /Gaetan_App. Locally the app runs at the root.
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

const nextConfig: NextConfig = {
  // Static export: this first version runs entirely in the browser (see docs/ARCHITECTURE.md).
  output: 'export',
  basePath,
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
};

export default nextConfig;
