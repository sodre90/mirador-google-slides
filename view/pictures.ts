import { useEffect, useState } from "react";

const addresses = new Map<string, Promise<string>>();

function addressOf(path: string): Promise<string> {
  const known = addresses.get(path);
  if (known) return known;
  const asked = window.mirador.mediaUrl(path);
  addresses.set(path, asked);
  asked.catch(() => addresses.delete(path));
  return asked;
}

export interface PictureAddress {
  /** Where the picture streams from, once Mirador grants it. */
  url: string | null;
  failed: boolean;
}

/** The address a slide picture streams from; `failed` when Mirador won't grant one, so the slide gets drawn instead. */
export function usePictureUrl(path: string | undefined): PictureAddress {
  const [answer, setAnswer] = useState<{ path: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!path) return;
    let wanted = true;
    addressOf(path).then(
      (url) => wanted && setAnswer({ path, url }),
      () => wanted && setAnswer({ path, url: null }),
    );
    return () => {
      wanted = false;
    };
  }, [path]);
  const answered = Boolean(path) && answer?.path === path;
  return { url: answered ? answer!.url : null, failed: answered && answer!.url === null };
}
