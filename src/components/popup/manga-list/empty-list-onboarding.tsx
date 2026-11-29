import { useState } from "react";
import { Box, Button } from "@mui/material";

function getSupportedSites(): string[] {
  const runtime = globalThis?.chrome?.runtime;
  const contentScripts = runtime?.getManifest?.().content_scripts as
    | { matches?: string[] }[]
    | undefined;

  return Array.from(
    new Set(
      (contentScripts || [])
        .flatMap((script) => script.matches || [])
        .map((pattern) => pattern.match(/^\*:\/\/([^/]+)\//)?.[1])
        .filter((host): host is string => Boolean(host)),
    ),
  );
}

export default function EmptyListOnboarding() {
  const [showSupportedSites, setShowSupportedSites] = useState(false);
  const supportedSites = getSupportedSites();

  return (
    <Box sx={{ p: 3, textAlign: "center" }}>
      <Box sx={{ mb: 1 }}>
        Start reading on a supported site and your manga will appear here.
      </Box>
      <Button
        size="small"
        onClick={() => setShowSupportedSites((visible) => !visible)}
        aria-expanded={showSupportedSites}
      >
        {showSupportedSites ? "Hide supported sites" : "Supported sites"}
      </Button>
      {showSupportedSites && (
        <Box component="ul" sx={{ mt: 1, mb: 0, pl: 2, textAlign: "left" }}>
          {supportedSites.map((host) => (
            <li key={host}>
              <a href={`https://${host}`} target="_blank" rel="noreferrer">
                {host}
              </a>
            </li>
          ))}
        </Box>
      )}
    </Box>
  );
}
