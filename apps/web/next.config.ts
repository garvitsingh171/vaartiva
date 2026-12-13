import type { NextConfig } from 'next';

const apiOrigin = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:5000';
const nextConfig: NextConfig = {
  // API uploads allow at most 20 MiB of bytes plus bounded multipart framing.
  experimental: { proxyClientMaxBodySize: '21mb' },
  async headers() {
    return [
      {
        source: '/join',
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Cache-Control', value: 'private, no-store' },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      { source: '/api/auth/:path*', destination: `${apiOrigin}/api/auth/:path*` },
      { source: '/me', destination: `${apiOrigin}/me` },
      { source: '/me/:path*', destination: `${apiOrigin}/me/:path*` },
      { source: '/privacy/deletion/receipt', destination: `${apiOrigin}/privacy/deletion/receipt` },
      {
        source: '/api/business/me/notifications/:path*',
        destination: `${apiOrigin}/me/notifications/:path*`,
      },
      { source: '/api/business/workspaces', destination: `${apiOrigin}/workspaces` },
      { source: '/api/business/workspaces/:path*', destination: `${apiOrigin}/workspaces/:path*` },
      {
        source: '/api/business/workspace-invitations/:path*',
        destination: `${apiOrigin}/workspace-invitations/:path*`,
      },
      { source: '/api/business/meetings/:path*', destination: `${apiOrigin}/meetings/:path*` },
      {
        source: '/api/business/meeting-invitations/:path*',
        destination: `${apiOrigin}/meeting-invitations/:path*`,
      },
      { source: '/api/business/guest/:path*', destination: `${apiOrigin}/guest/:path*` },
    ];
  },
};

export default nextConfig;
