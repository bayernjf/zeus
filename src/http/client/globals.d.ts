/** Ambient contracts injected into the served browser pages by the host. */
interface Window {
  __ZEUS_PAGE_LANG__?: string;
  __ZEUS_PAGE_TOKEN__?: string;
  __ZEUS_HUB_AUTH__?: boolean;
  __ZEUS_BOARD_ORGS__?: Array<{ id: string; name?: string; code?: string }>;
  __ZEUS_ON_LANG__?: (lang: string) => void;
  __ZEUS_SUPERVISOR_CONN__?: { token?: string } | null;
}
