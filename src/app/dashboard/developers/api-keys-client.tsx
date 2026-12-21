"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Check, Copy, KeyRound } from "lucide-react";
import { EmptyState, Panel } from "@/components/dashboard/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { createApiKey, revokeApiKey } from "./actions";

export type ApiKeyRow = {
  id: string;
  name: string;
  environment: "test" | "live";
  key_prefix: string;
  scopes: string[];
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

const dateFmt = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", year: "numeric" });
const fmt = (iso: string | null) => (iso ? dateFmt.format(new Date(iso)) : "Never");

export function ApiKeysClient({ keys, baseUrl }: { keys: ApiKeyRow[]; baseUrl: string }) {
  const [name, setName] = useState("");
  const [environment, setEnvironment] = useState<"test" | "live">("test");
  const [newKey, setNewKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const active = keys.filter((k) => !k.revoked_at);
  const revoked = keys.filter((k) => k.revoked_at);

  function create(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      const result = await createApiKey({ name, environment });
      if (!result.ok) return void toast.error(result.error);
      setNewKey(result.key);
      setCopied(false);
      setName("");
      toast.success("API key created");
    });
  }

  function revoke(id: string) {
    start(async () => {
      const result = await revokeApiKey(id);
      setConfirming(null);
      if (result.ok) toast.success("Key revoked. It stops working immediately.");
      else toast.error(result.error);
    });
  }

  async function copy() {
    if (!newKey) return;
    try {
      await navigator.clipboard.writeText(newKey);
      setCopied(true);
    } catch {
      toast.error("Could not copy. Select the key and copy it manually.");
    }
  }

  return (
    <>
      {newKey ? (
        <Panel accent="success">
          <h2 className="text-base font-semibold text-navy">Copy your new key now</h2>
          <p className="mt-1 text-sm text-graphite">
            This is the only time the full key is shown. We don&apos;t store it, so if you lose it you&apos;ll need to
            create a new one. Share it only over a secure channel, never in plain email or chat.
          </p>
          <div className="mt-3 flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-md border border-stone bg-muted px-3 py-2 font-mono text-xs text-navy">
              {newKey}
            </code>
            <Button type="button" variant="outline" onClick={copy} aria-label="Copy key">
              {copied ? <Check /> : <Copy />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <Button type="button" variant="ghost" size="sm" className="mt-3" onClick={() => setNewKey(null)}>
            I&apos;ve saved it
          </Button>
        </Panel>
      ) : null}

      <Panel>
        <h2 className="text-base font-semibold text-navy">Create a key</h2>
        <p className="mt-1 text-sm text-graphite">
          Start with a <strong>test</strong> key while you build. Test keys never create real orders or charges. Switch
          to a <strong>live</strong> key when you go live. Send requests to{" "}
          <code className="font-mono text-xs text-navy">{baseUrl}</code> with the header{" "}
          <code className="font-mono text-xs text-navy">Authorization: Bearer &lt;key&gt;</code>.
        </p>
        <form onSubmit={create} className="mt-4 flex flex-wrap items-end gap-3">
          <div className="flex min-w-56 flex-1 flex-col gap-1.5">
            <Label htmlFor="key-name">Name</Label>
            <Input
              id="key-name"
              value={name}
              maxLength={60}
              placeholder="e.g. Rainbow Trout integration"
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Environment</span>
            <div className="flex rounded-lg border border-stone p-0.5" role="radiogroup" aria-label="Environment">
              {(["test", "live"] as const).map((env) => (
                <button
                  key={env}
                  type="button"
                  role="radio"
                  aria-checked={environment === env}
                  onClick={() => setEnvironment(env)}
                  className={cn(
                    "rounded-md px-3 py-1 text-sm font-medium capitalize transition-colors",
                    environment === env ? "bg-navy text-white" : "text-graphite hover:text-navy",
                  )}
                >
                  {env}
                </button>
              ))}
            </div>
          </div>
          <Button type="submit" disabled={pending || !name.trim()}>
            <KeyRound />
            Create key
          </Button>
        </form>
      </Panel>

      <Panel accent="teal">
        <h2 className="mb-3 text-base font-semibold text-navy">Your keys</h2>
        {active.length === 0 ? (
          <EmptyState
            icon={<KeyRound className="size-6" />}
            title="No API keys yet"
            body="Create a key above to connect your systems."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-graphite">
                <tr>
                  <th className="py-2 pr-4 font-medium">Name</th>
                  <th className="py-2 pr-4 font-medium">Key</th>
                  <th className="py-2 pr-4 font-medium">Created</th>
                  <th className="py-2 pr-4 font-medium">Last used</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {active.map((k) => (
                  <tr key={k.id} className="border-t border-stone">
                    <td className="py-2.5 pr-4">
                      <span className="font-medium text-navy">{k.name}</span>
                      <EnvBadge env={k.environment} />
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-graphite">{k.key_prefix}…</td>
                    <td className="py-2.5 pr-4 text-graphite">{fmt(k.created_at)}</td>
                    <td className="py-2.5 pr-4 text-graphite">{fmt(k.last_used_at)}</td>
                    <td className="py-2.5 text-right">
                      {confirming === k.id ? (
                        <span className="inline-flex items-center gap-1">
                          <Button size="sm" variant="destructive" disabled={pending} onClick={() => revoke(k.id)}>
                            Revoke now
                          </Button>
                          <Button size="sm" variant="ghost" disabled={pending} onClick={() => setConfirming(null)}>
                            Cancel
                          </Button>
                        </span>
                      ) : (
                        <Button size="sm" variant="ghost" onClick={() => setConfirming(k.id)}>
                          Revoke
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {revoked.length > 0 ? (
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer text-graphite">Revoked keys ({revoked.length})</summary>
            <ul className="mt-2 flex flex-col gap-1 text-graphite">
              {revoked.map((k) => (
                <li key={k.id}>
                  <span className="text-navy">{k.name}</span> <span className="font-mono text-xs">{k.key_prefix}…</span>{" "}
                  revoked {fmt(k.revoked_at)}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </Panel>
    </>
  );
}

function EnvBadge({ env }: { env: "test" | "live" }) {
  return (
    <span
      className={cn(
        "ml-2 rounded px-1.5 py-0.5 align-middle text-[10px] font-semibold uppercase",
        env === "live" ? "bg-success/15 text-success" : "bg-gold/20 text-navy",
      )}
    >
      {env}
    </span>
  );
}
