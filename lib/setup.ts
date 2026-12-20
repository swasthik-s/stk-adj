import type { SessionUser } from "@/lib/erp";

export type LocalDbStatus = {
  installed: boolean;
  running: boolean;
  uri?: string;
  data_dir?: string;
  detail: string;
};

export type ModuleInfo = { id: string; label: string; group: string };

/** GET /api/setup — what the first-run gate needs to pick a screen. */
export type SetupInfo = {
  complete: boolean;
  company: string;
  mode: string;
  uri: string;
  database: string;
  local: LocalDbStatus;
  connected: boolean;
  has_users: boolean;
  has_admin: boolean;
  detail: string;
  features: string[];
  catalog: ModuleInfo[];
  roles: Record<string, string[]>;
  role_labels: Record<string, string>;
  version: string;
};

/** POST /api/setup/test */
export type SetupTest = { ok: boolean; detail: string; local?: LocalDbStatus };

/** POST /api/setup/complete */
export type SetupResult = {
  ok: boolean;
  token: string;
  expires_at: string;
  user: SessionUser;
  company: string;
  features: string[];
  created?: "created" | "updated";
  targets?: string[];
};

export type SetupPayload = {
  company: string;
  mode: "local" | "cloud";
  uri?: string;
  features: string[];
  admin: { username: string; display_name: string; password: string };
};
