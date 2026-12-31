export type Request = {
  host: string;
  profile: string;
  cwd: string;
  op: string;
  value: string;
  key: string;
};
export type View = {
  state: "connecting" | "ready" | "busy" | "closed";
  sessionId: string;
  error: string;

  ask?: {
    id: string;
    title: string;
    options: { optionId: string; kind: string; name: string }[];
  };
};
