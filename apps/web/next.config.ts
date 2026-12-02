import type { NextConfig } from 'next';

const apiOrigin = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:5000';
const nextConfig: NextConfig = {
  async rewrites() {
    return [
      { source: '/api/auth/:path*', destination: `${apiOrigin}/api/auth/:path*` },
      { source: '/me', destination: `${apiOrigin}/me` },
      { source: '/me/:path*', destination: `${apiOrigin}/me/:path*` },
    ];
  },
};

export default nextConfig;
