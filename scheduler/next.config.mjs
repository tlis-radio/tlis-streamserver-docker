// Strih: the clip editor is its own container (../editor), served under the curator's address at /editor.
// Same address = same localStorage, so the editor uses the curator's login as it is (no second login).
// The target is read when the image is built; both compose files name the service `editor`.
const EDITOR = process.env.EDITOR_URL ?? 'http://editor:3000';

/** @type {import('next').NextConfig} */
export default {
  serverExternalPackages: ['better-sqlite3', 'music-metadata'],
  async rewrites() {
    return [
      { source: '/editor', destination: `${EDITOR}/editor` },
      { source: '/editor/:path*', destination: `${EDITOR}/editor/:path*` },
    ];
  },
};
