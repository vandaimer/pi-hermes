import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { thingPage, TerminalIcon } from "@earendil-works/pi-roam/v1/web";
import { Connections, labels, Hermes } from "./contract.ts";
export default defineFacet((_host, self) => {
  self.contribute(Translations, labels.translations);
  thingPage(self, Connections, {
    title: labels.message("title"),
    icon: TerminalIcon,
    views: [],
    configuration: true,
    settings: { component: ConnectionSettings, read: ["hosts"] as const },
  });
  thingPage(self, Hermes, {
    title: labels.message("provider"),
    icon: TerminalIcon,
    views: [],
  });
});

import { useState } from "react";
import { Button, Stack } from "@earendil-works/elanor-react";
import {
  type ThingSettingsProps,
  useAction,
  RowList,
  RowHeading,
  RowNote,
  ValueRow,
  InputRow,
  ErrorLine,
  ConfirmPopover,
} from "@earendil-works/pi-roam/v1/web";
function ConnectionSettings({
  held,
  readOnly,
}: ThingSettingsProps<typeof Connections, readonly ["hosts"]>) {
  const action = useAction(held);
  const edit = held.can.edit;
  const [host, setHost] = useState("");
  const [cwd, setCwd] = useState("");
  const [original, setOriginal] = useState({ host: "", cwd: "" });
  const [status, setStatus] = useState("");
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState("");
  const hosts = held.data.hosts;
  const name = host.trim();
  const exists = hosts.some((item) => item.host === name);
  function reset() {
    setVerified(false);
    setStatus("");
  }
  async function run(mode: "local" | "test" | "save") {
    if (!edit || action.pending) return;
    reset();
    setBusy(mode);
    const target =
      mode === "local"
        ? { host: "", cwd: "" }
        : { host: name, cwd: cwd.trim() };
    const result = await action.run((ctx) =>
      mode === "save"
        ? edit.save(
            { ...target, previous: original.host === name ? original.cwd : "" },
            ctx,
          )
        : edit.test(target, ctx),
    );
    setBusy("");
    if (result.kind === "done") {
      const check = result.value;
      setVerified(mode === "test");
      setStatus(
        `${mode === "save" ? "Saved" : "Check passed"} · ${target.host || "This device"} · ${check.cwd} · ACP checked: ${check.profile} · Profiles: ${check.profiles.join(", ")}`,
      );
      if (mode === "save") {
        setOriginal({ host: "", cwd: "" });
        setHost("");
        setCwd("");
      }
    }
  }
  if (!edit || readOnly)
    return (
      <RowNote>Only administrators can manage pi-hermes connections.</RowNote>
    );
  return (
    <Stack align="stretch" gap="small">
      <RowHeading>Hermes Agent</RowHeading>
      <RowList>
        <ValueRow
          Icon={TerminalIcon}
          label="This device"
          description="Check local profiles and ACP without SSH."
          control={
            <Button
              hierarchy="secondary"
              disabled={action.pending}
              pending={busy === "local"}
              onClick={() => void run("local")}
            >
              Test local
            </Button>
          }
        />
      </RowList>
      {hosts.length > 0 && (
        <>
          <RowHeading>Saved SSH hosts</RowHeading>
          <RowList>
            {hosts.map((item) => (
              <ValueRow
                key={item.host}
                Icon={TerminalIcon}
                label={item.host}
                description={item.cwd}
                control={
                  <Stack direction="row" gap="xxSmall">
                    <Button
                      hierarchy="secondary"
                      disabled={action.pending}
                      onClick={() => {
                        reset();
                        setOriginal(item);
                        setHost(item.host);
                        setCwd(item.cwd);
                      }}
                    >
                      Edit
                    </Button>
                    <ConfirmPopover
                      trigger={
                        <Button hierarchy="secondary" disabled={action.pending}>
                          Remove
                        </Button>
                      }
                      title={`Remove ${item.host}?`}
                      text="This removes the host from the picker. It does not delete remote files or sessions."
                      act="Remove"
                      onConfirm={async (ctx) => {
                        await edit.remove(item, ctx);
                        if (item.host !== name) return;
                        setOriginal({ host: "", cwd: "" });
                        reset();
                        setHost("");
                        setCwd("");
                      }}
                    />
                  </Stack>
                }
              />
            ))}
          </RowList>
        </>
      )}
      {exists && original.host !== name && (
        <RowNote>
          Select Edit beside the saved host to change its folder.
        </RowNote>
      )}
      <RowHeading>{exists ? "Edit SSH host" : "Add SSH host"}</RowHeading>
      <RowNote>
        Use an SSH alias or user@host trusted by the Pi server. Keys and ports
        come from OpenSSH. No passwords are stored.
      </RowNote>
      <RowList>
        <InputRow
          label="SSH host"
          placeholder="lab or agent@server.example.com"
          value={host}
          onChange={(v) => {
            if (!action.pending) {
              reset();
              setOriginal({ host: "", cwd: "" });
              setHost(v);
            }
          }}
        />
        <InputRow
          label="Remote folder"
          placeholder="Leave blank for the remote home"
          value={cwd}
          onChange={(v) => {
            if (!action.pending) {
              reset();
              setCwd(v);
            }
          }}
        />
      </RowList>
      <Stack direction="row" gap="small">
        <Button
          hierarchy="secondary"
          pending={busy === "test"}
          disabled={!name || action.pending}
          onClick={() => void run("test")}
        >
          Test connection
        </Button>
        <Button
          disabled={
            !verified || action.pending || (exists && original.host !== name)
          }
          pending={busy === "save"}
          onClick={() => void run("save")}
        >
          {exists ? "Save changes" : "Add host"}
        </Button>
      </Stack>
      {busy && (
        <RowNote>
          {busy === "save"
            ? "Rechecking and refreshing profiles…"
            : "Checking folder, profiles and ACP…"}
        </RowNote>
      )}
      {status && <RowNote>{status}</RowNote>}
      <ErrorLine text={action.error} />
    </Stack>
  );
}
