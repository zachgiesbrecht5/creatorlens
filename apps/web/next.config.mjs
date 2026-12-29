/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@creatorlens/engine"],
  // The app uses plain <img> tags, never next/image, but Next.js still answers /_next/image and this file let it fetch
  // and process an image from any address. That endpoint is where GHSA-2464-fhr4-w9xw (remote code execution) lives.
  // unoptimized turns it off.
  images: { unoptimized: true },
};
export default nextConfig;
