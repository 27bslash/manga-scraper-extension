import { useEffect, useState } from "react";
import { Box, Button, Stack, TextField, Typography } from "@mui/material";

const PREVIOUS_ID_KEY = "dev-previous-id";
const USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function readStorage<T>(key: string): Promise<T | undefined> {
  return new Promise((resolve) => {
    const storage = (globalThis as any)?.chrome?.storage?.local;
    if (!storage?.get) {
      resolve(undefined);
      return;
    }
    storage.get([key], (result: Record<string, unknown>) =>
      resolve(result?.[key] as T | undefined),
    );
  });
}

function writeStorage(items: Record<string, unknown>): Promise<void> {
  return new Promise((resolve) => {
    const storage = (globalThis as any)?.chrome?.storage?.local;
    if (!storage?.set) {
      resolve();
      return;
    }
    storage.set(items, resolve);
  });
}

function newEmptyUserId() {
  const suffix =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}`;
  return `dev-${suffix}`;
}

export default function DevControls() {
  const [open, setOpen] = useState(false);
  const [currentId, setCurrentId] = useState("");
  const [draft, setDraft] = useState("");
  const [previousId, setPreviousId] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    const id = (await readStorage<string>("id")) || "";
    setCurrentId(id);
    setDraft(id);
    setPreviousId((await readStorage<string>(PREVIOUS_ID_KEY)) || "");
  };

  useEffect(() => {
    void refresh();
  }, []);

  const switchTo = (nextId: string) => {
    const userId = nextId.trim();
    const runtime = (globalThis as any)?.chrome?.runtime;
    if (!runtime?.sendMessage) {
      setStatus("Extension APIs unavailable");
      return;
    }
    if (!USER_ID_PATTERN.test(userId)) {
      setStatus("Invalid user id");
      return;
    }
    setBusy(true);
    setStatus(`Switching to ${userId}...`);
    void (async () => {
      if (currentId && currentId !== userId) {
        await writeStorage({ [PREVIOUS_ID_KEY]: currentId });
      }
      runtime.sendMessage(
        { type: "devSwitchUser", userId },
        (response: { ok?: boolean; error?: string }) => {
          const runtimeError = runtime.lastError;
          if (runtimeError) {
            setBusy(false);
            setStatus(runtimeError.message);
            return;
          }
          if (!response?.ok) {
            setBusy(false);
            setStatus(response?.error || "Switch failed");
            return;
          }
          window.location.reload();
        },
      );
    })();
  };

  if (!open) {
    return (
      <Box sx={{ width: "500px", px: 1, py: 0.5, textAlign: "right" }}>
        <Button size="small" sx={{ minWidth: 0 }} onClick={() => setOpen(true)}>
          dev
        </Button>
      </Box>
    );
  }

  return (
    <Box
      sx={{
        width: "500px",
        p: 1,
        borderTop: 1,
        borderColor: "divider",
        bgcolor: "background.paper",
      }}
    >
      <Stack spacing={1}>
        <Stack direction="row" alignItems="center" justifyContent="space-between">
          <Typography variant="caption" sx={{ fontFamily: "monospace" }}>
            user: {currentId || "unknown"}
          </Typography>
          <Button size="small" onClick={() => setOpen(false)}>
            hide
          </Button>
        </Stack>
        <Stack direction="row" spacing={1}>
          <TextField
            size="small"
            fullWidth
            label="user id"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") switchTo(draft);
            }}
            sx={{ input: { fontFamily: "monospace" } }}
          />
          <Button variant="contained" disabled={busy} onClick={() => switchTo(draft)}>
            switch
          </Button>
        </Stack>
        <Stack direction="row" spacing={1}>
          <Button
            size="small"
            variant="outlined"
            disabled={busy}
            onClick={() => switchTo(newEmptyUserId())}
          >
            empty list (new id)
          </Button>
          <Button
            size="small"
            variant="outlined"
            disabled={busy || !previousId || previousId === currentId}
            onClick={() => switchTo(previousId)}
          >
            restore {previousId ? `(${previousId.slice(0, 8)}...)` : ""}
          </Button>
        </Stack>
        {status && (
          <Typography variant="caption" color="text.secondary">
            {status}
          </Typography>
        )}
      </Stack>
    </Box>
  );
}
