import { lazy, Suspense, useEffect, type ComponentType } from "react";
import { Redirect, Route, Switch, useLocation, useParams } from "wouter";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster as SonnerToaster } from "sonner";
import { queryClient } from "./lib/queryClient";
import { AuthProvider, useAuth } from "./lib/auth";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppShell } from "@/components/app/AppShell";
import { Loading } from "@/components/app/kit";
import NotFound from "@/pages/not-found";
import type { PageKey } from "@/seo/pages";
import { TOPIC_PATHS } from "@/seo/topics";
import { BLOG_PATHS } from "@/seo/blog";

/**
 * A lazy page that can be loaded ahead of the first render. main.tsx preloads the
 * page a pre-rendered URL needs (see seo/pages.ts), so React replaces the static
 * HTML with the same page directly instead of flashing the Suspense fallback.
 */
function preloadable(load: () => Promise<{ default: ComponentType<any> }>) {
  let loaded: ComponentType<any> | null = null;
  const preload = () => load().then((m) => (loaded = m.default));
  const Lazy = lazy(() => load().then((m) => ((loaded = m.default), m)));
  const Page = (props: any) => {
    const C = loaded;
    return C ? <C {...props} /> : <Lazy {...props} />;
  };
  return Object.assign(Page, { preload });
}

// Public pages
const Landing = preloadable(() => import("@/pages/marketing/Landing"));
const Login = lazy(() => import("@/pages/marketing/Login"));
const ForgotPassword = lazy(() => import("@/pages/ForgotPassword"));
const ResetPassword = lazy(() => import("@/pages/ResetPassword"));
const PrivacyPolicy = preloadable(() => import("@/pages/PrivacyPolicy"));
const TermsOfUse = preloadable(() => import("@/pages/TermsOfUse"));
const Support = preloadable(() => import("@/pages/Support"));
const TopicPage = preloadable(() => import("@/pages/marketing/TopicPage"));
const BlogIndex = preloadable(() => import("@/pages/marketing/BlogIndex"));
const BlogPostPage = preloadable(() => import("@/pages/marketing/BlogPost"));
const ObserveLive = lazy(() => import("@/pages/ObserveLive"));
const RunVideoShare = lazy(() => import("@/pages/RunVideoShare"));
const AdminHub = lazy(() => import("@/pages/AdminHub"));
const AdminAIConfig = lazy(() => import("@/pages/AdminAIConfig"));
const AdminCostDashboard = lazy(() => import("@/pages/AdminCostDashboard"));
const AdminDevUpdates = lazy(() => import("@/pages/AdminDevUpdates"));
const AdminSendPush = lazy(() => import("@/pages/AdminSendPush"));
const JoinTeam = lazy(() => import("@/pages/JoinTeam"));
const ImportStrava = lazy(() => import("@/pages/ImportStrava"));
const MyTeams = lazy(() => import("@/pages/MyTeams"));
const Coach = lazy(() => import("@/pages/Coach"));
const CoachPlayer = lazy(() => import("@/pages/CoachPlayer"));
const CoachRun = lazy(() => import("@/pages/CoachRun"));

// Signed-in app
const Dashboard = lazy(() => import("@/pages/app/Dashboard"));
const Runs = lazy(() => import("@/pages/app/Runs"));
const RunDetail = lazy(() => import("@/pages/app/RunDetail"));
const RunCompare = lazy(() => import("@/pages/app/RunCompare"));
const Training = lazy(() => import("@/pages/app/Training"));
const PlanDetail = lazy(() => import("@/pages/app/PlanDetail"));
const NewPlan = lazy(() => import("@/pages/app/NewPlan"));
const Goals = lazy(() => import("@/pages/app/Goals"));
const MyData = lazy(() => import("@/pages/app/MyData"));
const GroupRuns = lazy(() => import("@/pages/app/GroupRuns"));
const GroupRunDetail = lazy(() => import("@/pages/app/GroupRunDetail"));
const Friends = lazy(() => import("@/pages/app/Friends"));
const RoutesPage = lazy(() => import("@/pages/app/Routes"));
const Notifications = lazy(() => import("@/pages/app/Notifications"));
const Settings = lazy(() => import("@/pages/app/Settings"));

function ScrollToTop() {
  const [location] = useLocation();
  useEffect(() => {
    // Links like /#faq (the nav on the topic pages) land on their section.
    const target = window.location.hash ? document.getElementById(window.location.hash.slice(1)) : null;
    if (target) target.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [location]);
  return null;
}

const PageFallback = () => <div className="min-h-screen bg-root" />;

/** Signed-in route: redirects to /login (and back afterwards) without a session. */
function Private({ component: C }: { component: ComponentType<any> }) {
  const { session } = useAuth();
  const [location] = useLocation();
  if (!session) return <Redirect to={`/login?next=${encodeURIComponent(location)}`} />;
  return (
    <AppShell>
      <Suspense fallback={<Loading />}>
        <C />
      </Suspense>
    </AppShell>
  );
}

function Home() {
  const { session } = useAuth();
  if (session) return <Redirect to="/dashboard" />;
  return <Landing />;
}

function LegacyRunRedirect() {
  const { id } = useParams<{ id: string }>();
  return <Redirect to={`/runs/${id}`} />;
}

function Router() {
  return (
    <Suspense fallback={<PageFallback />}>
      <Switch>
        {/* Public */}
        <Route path="/" component={Home} />
        <Route path="/features" component={Landing} />
        <Route path="/login" component={Login} />
        <Route path="/forgot-password" component={ForgotPassword} />
        <Route path="/reset-password" component={ResetPassword} />
        <Route path="/privacy" component={PrivacyPolicy} />
        <Route path="/terms" component={TermsOfUse} />
        <Route path="/support" component={Support} />
        {TOPIC_PATHS.map((p) => (
          <Route key={p} path={p} component={TopicPage} />
        ))}
        <Route path="/blog" component={BlogIndex} />
        {BLOG_PATHS.map((p) => (
          <Route key={p} path={p} component={BlogPostPage} />
        ))}
        <Route path="/observe/:code" component={ObserveLive} />
        <Route path="/run-video/:id" component={RunVideoShare} />
        <Route path="/admin" component={AdminHub} />
        <Route path="/admin/ai-config" component={AdminAIConfig} />
        <Route path="/admin/costs" component={AdminCostDashboard} />
        <Route path="/admin/dev-updates" component={AdminDevUpdates} />
        <Route path="/admin/push" component={AdminSendPush} />

        {/* Teams and the coach console, and the Strava archive import (they manage their own sign-in) */}
        <Route path="/join/:code" component={JoinTeam} />
        <Route path="/import/strava" component={ImportStrava} />
        <Route path="/teams" component={MyTeams} />
        <Route path="/coach" component={Coach} />
        <Route path="/coach/:teamId/players/:userId" component={CoachPlayer} />
        <Route path="/coach/:teamId/runs/:runId" component={CoachRun} />

        {/* Signed in */}
        <Route path="/dashboard">{() => <Private component={Dashboard} />}</Route>
        <Route path="/runs">{() => <Private component={Runs} />}</Route>
        <Route path="/runs/compare">{() => <Private component={RunCompare} />}</Route>
        <Route path="/runs/:id">{() => <Private component={RunDetail} />}</Route>
        <Route path="/training">{() => <Private component={Training} />}</Route>
        <Route path="/training/new">{() => <Private component={NewPlan} />}</Route>
        <Route path="/training/:planId">{() => <Private component={PlanDetail} />}</Route>
        <Route path="/goals">{() => <Private component={Goals} />}</Route>
        <Route path="/my-data">{() => <Private component={MyData} />}</Route>
        <Route path="/group-runs">{() => <Private component={GroupRuns} />}</Route>
        <Route path="/group-runs/:id">{() => <Private component={GroupRunDetail} />}</Route>
        <Route path="/friends">{() => <Private component={Friends} />}</Route>
        <Route path="/routes">{() => <Private component={RoutesPage} />}</Route>
        <Route path="/notifications">{() => <Private component={Notifications} />}</Route>
        <Route path="/settings">{() => <Private component={Settings} />}</Route>

        {/* Old MVP URLs (bookmarks, emails, the apps' links) */}
        <Route path="/history">{() => <Redirect to="/runs" />}</Route>
        <Route path="/history/:id" component={LegacyRunRedirect} />
        <Route path="/profile">{() => <Redirect to="/settings" />}</Route>
        <Route path="/setup">{() => <Redirect to="/settings" />}</Route>
        <Route path="/notifications/manage">{() => <Redirect to="/settings?tab=notifications" />}</Route>
        <Route path="/events">{() => <Redirect to="/routes" />}</Route>
        <Route path="/event/:id">{() => <Redirect to="/routes" />}</Route>
        <Route path="/route-preview">{() => <Redirect to="/routes" />}</Route>
        <Route path="/friend/:friendId">{() => <Redirect to="/friends" />}</Route>
        <Route path="/run">{() => <Redirect to="/dashboard" />}</Route>

        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}

/** Pages that have pre-rendered HTML, by seo/pages.ts `page` key. */
export const PAGE_LOADERS: Record<PageKey, () => Promise<unknown>> = {
  landing: Landing.preload,
  privacy: PrivacyPolicy.preload,
  terms: TermsOfUse.preload,
  support: Support.preload,
  topic: TopicPage.preload,
  blog: BlogIndex.preload,
  blogPost: BlogPostPage.preload,
};

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <TooltipProvider>
          <ScrollToTop />
          <Toaster />
          <SonnerToaster position="top-center" theme="dark" richColors />
          <Router />
        </TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
