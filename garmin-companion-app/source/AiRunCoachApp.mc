// AI Run Coach - Garmin Connect IQ Companion App
// Main Application Entry Point
// RunView is the default screen with overlay messaging for auth flow.

using Toybox.Application as App;
using Toybox.WatchUi as Ui;
using Toybox.System as Sys;
using Toybox.Lang;
using Toybox.Communications as Comm;

// The app's own version, reported to the backend (pairing start, offline-batch upload) so we can
// tell which watch build a user is on. Connect IQ has no runtime API for reading the manifest
// version, so this MUST be kept in step with `version="..."` in manifest.xml on every bump —
// a hardcoded copy in PairingCodeManager previously drifted a release behind.
const APP_VERSION = "3.4.21";

// Crash diary (3.4.20). Every recorded IQ! crash ("Symbol Not Found / Failed invoking <symbol>",
// empty stack) came on the FIRST launch of a new version and the next launch was fine (31 Oct,
// 6 Nov, 21 Nov, 12 Dec). The 3.4.17 breadcrumbs only covered the first 10 s and never reported
// one, so now:
//  - every event goes to Sys.println ("DIAG +1.2s ..."), which a real watch writes to
//    GARMIN/APPS/LOGS/<PRG name>.TXT if that file exists (create it once over USB);
//  - the last DIAG_KEEP events of each launch are kept in Storage, and onStop() marks a clean
//    exit. A launch that finds no clean exit from the previous one reports its last events as
//    lastCrashInfo (shown on screen, sent to the phone in watchReady, logged on the server as
//    "Watch app crash breadcrumb"), however long that launch ran.
const DIAG_KEEP = 14;
const DIAG_MAX_WRITES = 80;   // Storage writes per launch; println is never capped
var gDiagLog = [];
var gDiagWrites = 0;
var gLaunchMs = 0;
var gLaunchNo = 0;   // 3.4.21: counts every launch that reaches our code (Storage "launchNo")

function diag(event) {
    try {
        var line = "+" + ((Sys.getTimer() - gLaunchMs) / 1000.0).format("%.1f") + "s " + event;
        Sys.println("DIAG " + line);
        if (gDiagWrites >= DIAG_MAX_WRITES) { return; }
        gDiagWrites += 1;
        gDiagLog.add(line);
        if (gDiagLog.size() > DIAG_KEEP) { gDiagLog = gDiagLog.slice(gDiagLog.size() - DIAG_KEEP, null); }
        App.Storage.setValue("diagLog", gDiagLog);
    } catch (e) {
        // Diagnostics must never be the thing that crashes the app.
    }
}

// Called first thing in the app's initialize(): report the previous launch if it never reached
// onStop(), then start this launch's diary.
function diagLaunch() {
    try {
        gLaunchMs = Sys.getTimer();
        var prev = App.Storage.getValue("diagLog");
        var clean = App.Storage.getValue("diagCleanExit");
        if (prev != null && (prev instanceof Lang.Array) && prev.size() > 0 && clean != true
                && App.Storage.getValue("lastCrashInfo") == null) {
            var from = prev.size() > 8 ? prev.size() - 8 : 0;
            var prevNo = App.Storage.getValue("launchNo");
            var txt = "No clean exit (launch " + ((prevNo != null) ? prevNo.toString() : "?") + "). Last: ";
            for (var i = from; i < prev.size(); i++) {
                txt += prev[i];
                if (i < prev.size() - 1) { txt += " | "; }
            }
            if (txt.length() > 400) { txt = txt.substring(txt.length() - 400, txt.length()); }
            App.Storage.setValue("lastCrashInfo", txt);
            Sys.println("DIAG previous launch: " + txt);
        }
        var n = App.Storage.getValue("launchNo");
        gLaunchNo = ((n instanceof Lang.Number) ? n : 0) + 1;
        App.Storage.setValue("launchNo", gLaunchNo);
        App.Storage.setValue("diagCleanExit", false);
        gDiagLog = [];
        gDiagWrites = 0;
    } catch (e) {
    }
}

// Kept for the existing call sites: a startup stage is just a diary entry now.
function bootStage(stage) {
    diag(stage);
}

// The video recording build has no phone (see PhoneLink._videoNoPhone).
(:video)   function phoneLinkDisabled() { return true; }
(:novideo) function phoneLinkDisabled() { return false; }

class AiRunCoachApp extends App.AppBase {

    private var _runView = null;
    // Phone messages: registered here, at the very start of the launch (as Garmin's own
    // Communications sample does), not when RunView appears. Messages the phone sent while the
    // app was closed (prepared run, open prompt re-sends) are delivered as soon as anything
    // registers; until RunView takes over they're held here (latest PHONE_QUEUE_MAX).
    private var _phoneHandler = null;
    private var _phoneQueue = [];
    private const PHONE_QUEUE_MAX = 6;

    function initialize() {
        AppBase.initialize();
        diagLaunch();
        diag("init v" + APP_VERSION + " #" + gLaunchNo);
    }

    function onStart(state) {
        diag("onStart");
        if (!phoneLinkDisabled()) {
            try {
                Comm.registerForPhoneAppMessages(method(:onPhoneRaw));
                diag("phone registered");
            } catch (e) {
                diag("phone register failed: " + e.getErrorMessage());
            }
        }
    }

    function onStop(state) {
        diag("onStop");
        // 3.4.21: leave no phone-message registration behind when the app closes. The crash
        // ("Failed invoking <symbol>", empty stack) is the system calling something, and on
        // 15 Dec the launch that crashed (opened from the phone's prompt) left no diary at all,
        // as if it died before any of our code ran: a callback kept from the previous launch,
        // called before this one re-registers, would do exactly that. Unproven; if registration
        // doesn't outlive the app this is a no-op. Messages sent while the app is closed still
        // wait in the mailbox, and the phone re-sends the prepared run on watchReady anyway.
        if (!phoneLinkDisabled()) {
            try { Comm.registerForPhoneAppMessages(null); } catch (e) { }
        }
        try { App.Storage.setValue("diagCleanExit", true); } catch (e) { }
    }

    function onPhoneRaw(msg as Comm.PhoneAppMessage) as Void {
        if (msg == null || msg.data == null) { return; }
        var data = msg.data;
        if (_phoneHandler != null) {
            _phoneHandler.invoke(data);
            return;
        }
        var t = (data instanceof Lang.Dictionary) ? data.get("type") : null;
        diag("held " + ((t != null) ? t.toString() : "?"));
        _phoneQueue.add(data);
        if (_phoneQueue.size() > PHONE_QUEUE_MAX) { _phoneQueue = _phoneQueue.slice(1, null); }
    }

    // PhoneLink.register(): RunView (or StartView) takes the phone messages, held ones first.
    function setPhoneHandler(handler) {
        _phoneHandler = handler;
        var held = _phoneQueue;
        _phoneQueue = [];
        if (held.size() > 0) { diag("delivering " + held.size() + " held"); }
        for (var i = 0; i < held.size(); i++) {
            if (_phoneHandler != null) { _phoneHandler.invoke(held[i]); }
        }
    }

    // Return RunView as the initial view (no StartView).
    // RunView displays overlay messaging to guide the user through auth & run flow.
    function getInitialView() {
        diag("view");
        _runView  = new RunView();
        diag("view built");
        var delegate = new RunDelegate();
        delegate.setView(_runView);
        return [_runView, delegate];
    }

    // Handle settings changes (e.g. from Garmin Connect app)
    function onSettingsChanged() {
        diag("settings changed");
        Ui.requestUpdate();
    }

    // Called by DataStreamer.onDataSent when the backend piggybacks a coaching cue.
    // Coaching audio plays on the phone/headphones — watch only delivers a haptic pulse.
    function onCoachingCue(cueText) {
        if (_runView != null) {
            _runView.setCoachingCue(cueText);
        }
    }

    // Called by DataStreamer when an HTTP data POST receives a 200 response.
    // Resets the HTTP failure counter so the offline buffer stays dormant when online.
    function onHttpSuccess() {
        if (_runView != null) {
            _runView.onHttpSuccess();
        }
    }

    // Called by DataStreamer when an HTTP data POST fails (non-200 / network error).
    // After HTTP_FAIL_THRESHOLD consecutive failures RunView activates the offline buffer.
    function onHttpFailure() {
        if (_runView != null) {
            _runView.onHttpFailure();
        }
    }

    // Called by DataStreamer.onBatchUploaded() when an offline batch syncs successfully.
    // Forwards to RunView so it can notify the phone via PhoneLink.
    function onBatchUploaded(sessionId, runId) {
        if (_runView != null) {
            _runView.onBatchUploaded(sessionId, runId);
        }
    }
}
