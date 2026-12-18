/** Video and social sites whose pages are downloaded through yt-dlp rather than as plain files. */
const MEDIA_DOMAINS = [
  'youtube.com',
  'youtu.be',
  'vimeo.com',
  'tiktok.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'facebook.com',
  'fb.watch',
  'twitch.tv',
  'kick.com',
  'dailymotion.com',
  'rumble.com',
  'streamable.com',
  'soundcloud.com',
  'bilibili.com',
  'threads.net',
  'threads.com',
  'reddit.com',
  'redd.it',
  'bsky.app',
];

/** True when the URL belongs to a media platform (YouTube, TikTok, Vimeo...). */
export function isMediaPlatformUrl(url: string): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return MEDIA_DOMAINS.some((d) => host === d || host.endsWith('.' + d));
  } catch {
    return false;
  }
}
