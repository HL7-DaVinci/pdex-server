import { TanStackDevtools } from "@tanstack/react-devtools";
import { createRootRoute, Link, Outlet } from "@tanstack/react-router";
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools";
import {
  ArrowLeftRight,
  ClipboardCheck,
  FileText,
  Handshake,
  Search,
  Settings,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useState } from "react";
import {
  DRAWER_WIDTH,
  RequestLogDrawer,
} from "@/components/request-log-drawer";
import { ServerStatus } from "@/components/server-status";
import { SettingsDialog } from "@/components/settings-dialog";
import {
  SignedInUser,
  SignInGate,
  useSignInRequired,
} from "@/components/sign-in-gate";
import { useSignInStatus } from "@/components/sign-in-section";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useFhirServer } from "@/hooks/use-fhir-server";
import { useB2bScenario, useMemberId } from "@/hooks/use-member";
import { NotFoundComponent } from "./-not-found";

const patientNavItems = [{ label: "Patients", to: "/", icon: Users }] as const;
const exactNavTargets = new Set<string>(["/", "/patient", "/provider"]);
const memberNavItems = [
  { label: "Patient record", to: "/patient", icon: FileText },
  {
    label: "Prior authorizations",
    to: "/patient/prior-authorizations",
    icon: ClipboardCheck,
  },
  { label: "Consent", to: "/patient/consent", icon: ShieldCheck },
] as const;
const providerNavItems = [
  { label: "Match", to: "/provider", icon: Search },
  { label: "Groups", to: "/provider/groups", icon: Users },
] as const;

const payerNavItems = [
  { label: "Lists", to: "/payer", icon: Handshake },
] as const;

export const Route = createRootRoute({
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
});

function RootComponent() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [requestLogOpen, setRequestLogOpen] = useState(false);
  const [requestLogPinned, setRequestLogPinned] = useState(false);
  const { memberId, isLoading: memberLoading } = useMemberId();
  const { active: provider } = useB2bScenario("provider");
  const { active: payer } = useB2bScenario("payer");
  const signInRequired = useSignInRequired();
  const { serverUrl } = useFhirServer();
  const { query: statusQuery } = useSignInStatus(serverUrl);
  const navItems =
    memberLoading || signInRequired !== false
      ? []
      : memberId
        ? memberNavItems
        : provider
          ? providerNavItems
          : payer
            ? payerNavItems
            : statusQuery.data?.signedIn
              ? patientNavItems
              : [];

  return (
    <TooltipProvider>
      <div
        className="flex min-h-screen flex-col transition-[margin] duration-300"
        style={
          requestLogOpen && requestLogPinned
            ? { marginRight: `max(${DRAWER_WIDTH}, 24rem)` }
            : undefined
        }
      >
        <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b px-4 bg-background/80 backdrop-blur-sm">
          <div className="flex shrink-0 items-center gap-4">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-md border border-border bg-background">
                <span className="text-sm font-semibold tracking-tight">PD</span>
              </div>
              <span className="text-sm font-semibold whitespace-nowrap">
                Da Vinci PDex
              </span>
            </div>

            <nav className="flex items-center gap-1">
              {navItems.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  activeProps={{
                    className:
                      "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm bg-accent text-foreground font-medium",
                  }}
                  activeOptions={{ exact: exactNavTargets.has(item.to) }}
                >
                  <item.icon className="h-4 w-4" />
                  <span>{item.label}</span>
                </Link>
              ))}
            </nav>
          </div>

          <div className="flex min-w-0 items-center gap-3 [&>*:not(:first-child)]:shrink-0">
            <SignedInUser />
            <ServerStatus showLatency />
            <ThemeToggle />

            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={() => setRequestLogOpen(!requestLogOpen)}
              aria-label="Toggle FHIR requests"
              aria-pressed={requestLogOpen}
            >
              <ArrowLeftRight className="h-4 w-4" />
            </Button>

            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={() => setSettingsOpen(true)}
              aria-label="Open settings"
            >
              <Settings className="h-4 w-4" />
            </Button>
          </div>
        </header>

        <main className="flex-1 overflow-auto bg-background">
          <SignInGate onOpenSettings={() => setSettingsOpen(true)}>
            <Outlet />
          </SignInGate>
        </main>
      </div>

      <RequestLogDrawer
        open={requestLogOpen}
        onClose={() => setRequestLogOpen(false)}
        onPinnedChange={setRequestLogPinned}
      />

      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />

      <TanStackDevtools
        config={{
          position: "bottom-right",
        }}
        plugins={[
          {
            name: "Tanstack Router",
            render: <TanStackRouterDevtoolsPanel />,
          },
        ]}
      />
    </TooltipProvider>
  );
}
