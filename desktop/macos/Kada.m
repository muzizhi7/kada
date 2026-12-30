#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>

static BOOL flag(NSString *name) {
    return [NSProcessInfo.processInfo.arguments containsObject:name];
}

static int fail(NSString *message) {
    if (flag(@"--no-alert")) {
        fprintf(stderr, "%s\n", message.UTF8String);
    } else {
        NSAlert *alert = [[NSAlert alloc] init];
        alert.messageText = @"Kada 无法打开";
        alert.informativeText = message;
        [alert runModal];
    }
    return 1;
}

// Login URLs are one-use credentials. Keep them out of logs, preferences and app arguments.
static BOOL localPage(NSURL *url, NSNumber *port) {
    return [url.scheme isEqual:@"http"] && [url.host isEqual:@"127.0.0.1"] &&
        !url.user && !url.password && [url.path isEqual:@"/"] && [url.port isEqual:port];
}

// Only fixed destinations and opaque capsule IDs may enter the browser URL.
static BOOL managementRoute(NSString *action) {
    return [action isKindOfClass:NSString.class] && (
        [action isEqual:@"manage"] || [action isEqual:@"connect"] || [action isEqual:@"settings"] ||
        [action isEqual:@"model"] || [action isEqual:@"projects"] ||
        [action rangeOfString:@"\\A(?:projects|connect)/[0-9a-f]{16}\\z" options:NSRegularExpressionSearch].location != NSNotFound);
}

static NSDictionary *mintSession(NSURL *root, NSString *data) {
    NSURL *runtime = [root URLByAppendingPathComponent:@"runtime"];
    NSMutableDictionary *env = NSProcessInfo.processInfo.environment.mutableCopy;
    [env removeObjectsForKeys:@[@"NODE_OPTIONS", @"NODE_PATH"]];
    env[@"HARNESS_DATA_DIR"] = data;
    env[@"PATH"] = [NSString stringWithFormat:@"%@:%@:/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin",
                                runtime.path, env[@"PATH"] ?: @"/usr/bin:/bin"];
    NSTask *task = [[NSTask alloc] init];
    task.executableURL = [runtime URLByAppendingPathComponent:@"node"];
    task.arguments = @[[root URLByAppendingPathComponent:@"dist/cli.js"].path,
                       @"ui", @"--desktop-session", @"--no-env-file"];
    task.environment = env;
    task.currentDirectoryURL = [NSURL fileURLWithPath:data isDirectory:YES];
    NSPipe *output = [NSPipe pipe];
    task.standardOutput = output;
    task.standardError = NSFileHandle.fileHandleWithStandardError;
    if (![task launchAndReturnError:NULL]) return nil;
    NSData *bytes = output.fileHandleForReading.readDataToEndOfFile;
    [task waitUntilExit];
    if (task.terminationStatus != 0) return nil;
    NSDictionary *session = [NSJSONSerialization JSONObjectWithData:bytes options:0 error:NULL];
    if (![session isKindOfClass:NSDictionary.class] || ![session[@"url"] isKindOfClass:NSString.class] ||
        ![session[@"firstRun"] isKindOfClass:NSNumber.class]) return nil;
    NSURL *url = [NSURL URLWithString:session[@"url"]];
    if (!localPage(url, url.port) || url.port.integerValue < 1 || url.port.integerValue > 65535 ||
        url.fragment || ![url.query hasPrefix:@"s="] || url.query.length <= 2) return nil;
    return session;
}

// The pet never takes keyboard focus. AppKit positions and dismisses its transient popover.
@interface PetView : NSImageView
@property (copy) void (^clicked)(void);
@property (copy) void (^moved)(void);
- (void)loadMotion:(NSURL *)url;
- (void)resetMotion;
@end

@implementation PetView {
    NSPoint _start, _origin;
    BOOL _dragging;
    NSArray<NSImage *> *_poses;
    NSTimer *_timer;
    NSInteger _pose;
    NSUInteger _taps;
}

// The original GLB is rendered into one transparent atlas. Only run a frame
// timer during a gesture, without keeping a WebGL view alive on the desktop.
- (void)loadMotion:(NSURL *)url {
    NSImage *sheet = [[NSImage alloc] initWithContentsOfURL:url];
    CGImageRef atlas = [sheet CGImageForProposedRect:NULL context:nil hints:nil];
    if (!atlas || CGImageGetWidth(atlas) != 8 * 192 || CGImageGetHeight(atlas) != 7 * 192) return;
    NSMutableArray *poses = [NSMutableArray arrayWithCapacity:56];
    for (int i = 0; i < 56; i++) {
        CGRect rect = CGRectMake(i % 8 * 192, i / 8 * 192, 192, 192);
        CGImageRef frame = CGImageCreateWithImageInRect(atlas, rect);
        if (!frame) return;
        [poses addObject:[[NSImage alloc] initWithCGImage:frame size:self.bounds.size]];
        CGImageRelease(frame);
    }
    _poses = poses;
    [self addTrackingArea:[[NSTrackingArea alloc] initWithRect:NSZeroRect
        options:NSTrackingMouseEnteredAndExited | NSTrackingActiveAlways | NSTrackingInVisibleRect
        owner:self userInfo:nil]];
    [NSWorkspace.sharedWorkspace.notificationCenter addObserver:self selector:@selector(accessibilityChanged:)
        name:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification object:nil];
}
- (void)dealloc { [_timer invalidate]; }
- (void)accessibilityChanged:(NSNotification *)note { [self resetMotion]; }
- (BOOL)canAnimate {
    return _poses && self.window.visible && !NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
}
- (void)showPose:(NSInteger)index {
    _pose = index;
    self.image = _poses[index];
    [self.window invalidateShadow];
}
- (void)resetMotion {
    [_timer invalidate];
    if (!_poses) return;
    [self showPose:0];
    if (![self canAnimate]) return;
    __weak PetView *owner = self;
    _timer = [NSTimer scheduledTimerWithTimeInterval:5 + arc4random_uniform(5) repeats:NO block:^(NSTimer *timer) {
        [owner playFrom:0 to:7 interval:0.078];
    }];
    _timer.tolerance = 0.35;
}
- (void)playFrom:(NSInteger)first to:(NSInteger)last interval:(NSTimeInterval)interval {
    if (![self canAnimate]) return;
    [_timer invalidate];
    [self showPose:first];
    __weak PetView *owner = self;
    _timer = [NSTimer timerWithTimeInterval:interval repeats:YES block:^(NSTimer *timer) {
        PetView *view = owner;
        if (!view) { [timer invalidate]; return; }
        [view showPose:view->_pose + (last > first ? 1 : -1)];
        if (view->_pose == last) {
            [timer invalidate];
            if (last != 13) [view resetMotion];
        }
    }];
    [NSRunLoop.mainRunLoop addTimer:_timer forMode:NSRunLoopCommonModes];
}
- (void)mouseEntered:(NSEvent *)event {
    if (_pose < 13) [self playFrom:MAX(8, _pose) to:13 interval:0.04];
}
- (void)mouseExited:(NSEvent *)event {
    if (_pose == 8) [self resetMotion];
    else if (_pose > 8 && _pose <= 13) [self playFrom:_pose to:8 interval:0.035];
}
- (BOOL)acceptsFirstMouse:(NSEvent *)event { return YES; }
- (void)mouseDown:(NSEvent *)event {
    _start = NSEvent.mouseLocation;
    _origin = self.window.frame.origin;
    _dragging = NO;
}
- (void)mouseDragged:(NSEvent *)event {
    NSPoint p = NSEvent.mouseLocation;
    CGFloat dx = p.x - _start.x, dy = p.y - _start.y;
    if (!_dragging && hypot(dx, dy) < 4) return;
    _dragging = YES;
    [self.window setFrameOrigin:NSMakePoint(_origin.x + dx, _origin.y + dy)];
}
- (void)mouseUp:(NSEvent *)event {
    if (_dragging) self.moved();
    else {
        // Let the pieces finish snapping together even if the panel is toggled again.
        if (_pose < 14 && [self canAnimate]) {
            if (++_taps % 5 == 0) [self playFrom:14 to:31 interval:0.04];
            else [self playFrom:32 to:55 interval:0.04];
        }
        self.clicked();
    }
}
@end

@interface Kada : NSObject <NSApplicationDelegate, NSPopoverDelegate, WKNavigationDelegate, WKScriptMessageHandler>
@property (copy) NSString *data;
@property (strong) NSURL *root;
@end

@implementation Kada {
    NSPanel *_pet;
    NSStatusItem *_status;
    NSMenu *_menu;
    NSMenuItem *_visibility;
    NSMutableDictionary *_state;
    NSString *_statePath;
    NSPopover *_panel;
    WKWebView *_page;
    NSNumber *_port;
    NSString *_requested, *_route;
    BOOL _minting, _reauthenticating, _smoke;
    NSUInteger _smokeStep;
}

- (void)save {
    _state[@"position"] = NSStringFromPoint(_pet.frame.origin);
    [_state writeToFile:_statePath atomically:YES];
}

- (void)constrainPosition {
    NSRect visible = (_pet.screen ?: NSScreen.mainScreen).visibleFrame;
    NSRect rect = _pet.frame;
    [_pet setFrameOrigin:NSMakePoint(
        MAX(NSMinX(visible), MIN(rect.origin.x, NSMaxX(visible) - rect.size.width)),
        MAX(NSMinY(visible), MIN(rect.origin.y, NSMaxY(visible) - rect.size.height)))];
}

- (void)applicationDidChangeScreenParameters:(NSNotification *)note { [self constrainPosition]; }

- (void)setHidden:(BOOL)hidden {
    if (hidden) [_pet orderOut:nil];
    else {
        [self constrainPosition];
        [_pet orderFrontRegardless];
    }
    [(PetView *)_pet.contentView resetMotion];
    _visibility.title = hidden ? @"显示桌宠" : @"隐藏桌宠，只留菜单栏";
    _state[@"hidden"] = @(hidden);
}

- (void)togglePet {
    [self dismiss];
    [self setHidden:_pet.visible];
    [self save];
}

- (void)statusClick {
    if (NSApp.currentEvent.type == NSEventTypeRightMouseUp ||
        (NSApp.currentEvent.modifierFlags & NSEventModifierFlagControl)) {
        [self dismiss];
        [_menu popUpMenuPositioningItem:nil atLocation:NSZeroPoint inView:_status.button];
    } else [self toggleMenu];
}

- (void)setupDesktop {
    _statePath = [self.data stringByAppendingPathComponent:@"desktop-pet.plist"];
    _state = [NSMutableDictionary dictionaryWithContentsOfFile:_statePath] ?: [NSMutableDictionary dictionary];
    _menu = [[NSMenu alloc] init];
    [_menu addItemWithTitle:@"查看项目进度" action:@selector(toggleMenu) keyEquivalent:@""];
    _visibility = [_menu addItemWithTitle:@"隐藏桌宠" action:@selector(togglePet) keyEquivalent:@""];
    [_menu addItemWithTitle:@"打开 Kada" action:@selector(manage) keyEquivalent:@""];
    [_menu addItem:NSMenuItem.separatorItem];
    [_menu addItemWithTitle:@"退出桌宠" action:@selector(quit) keyEquivalent:@"q"];
    for (NSMenuItem *item in _menu.itemArray) item.target = self;

    _status = [NSStatusBar.systemStatusBar statusItemWithLength:NSSquareStatusItemLength];
    NSImage *icon = [[NSImage alloc] initWithContentsOfURL:[self.root URLByAppendingPathComponent:@"dist/ui/kada-companion.png"]];
    icon.size = NSMakeSize(20, 20);
    icon.template = YES;
    _status.button.image = icon;
    _status.button.toolTip = @"Kada · 查看项目进度，右键打开菜单";
    _status.button.target = self;
    _status.button.action = @selector(statusClick);
    [_status.button sendActionOn:NSEventMaskLeftMouseUp | NSEventMaskRightMouseUp];

    NSRect visible = NSScreen.mainScreen.visibleFrame;
    NSPoint point = NSMakePoint(NSMaxX(visible) - 118, NSMinY(visible) + 28);
    if ([_state[@"position"] isKindOfClass:NSString.class]) point = NSPointFromString(_state[@"position"]);
    _pet = [[NSPanel alloc] initWithContentRect:NSMakeRect(point.x, point.y, 82, 82)
        styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
        backing:NSBackingStoreBuffered defer:NO];
    _pet.backgroundColor = NSColor.clearColor;
    _pet.opaque = NO;
    _pet.hasShadow = YES;
    _pet.hidesOnDeactivate = NO;
    _pet.level = NSFloatingWindowLevel;
    _pet.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces |
        NSWindowCollectionBehaviorIgnoresCycle | NSWindowCollectionBehaviorFullScreenNone;
    PetView *pet = [[PetView alloc] initWithFrame:_pet.contentView.bounds];
    pet.image = [[NSImage alloc] initWithContentsOfURL:[self.root URLByAppendingPathComponent:@"dist/ui/kada-cube-3d.png"]];
    [pet loadMotion:[self.root URLByAppendingPathComponent:@"dist/ui/kada-pet-motion.png"]];
    pet.imageScaling = NSImageScaleProportionallyUpOrDown;
    pet.toolTip = @"Kada · 点按查看进度，拖动调整位置";
    pet.menu = _menu;
    __weak Kada *owner = self;
    pet.clicked = ^{ [owner toggle:@"companion"]; };
    pet.moved = ^{ [owner dismiss]; [owner constrainPosition]; [owner save]; };
    _pet.contentView = pet;
    [self setHidden:[_state[@"hidden"] boolValue]];
}

- (void)applicationDidFinishLaunching:(NSNotification *)note {
    _smoke = flag(@"--smoke");
    if (!_smoke) {
        [self setupDesktop];
    } else {
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 30 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
            fprintf(stderr, "Kada companion timed out at step %lu\n", (unsigned long)self->_smokeStep);
            exit(1);
        });
    }
    [self request:@"startup"];
}

- (BOOL)applicationShouldHandleReopen:(NSApplication *)sender hasVisibleWindows:(BOOL)visible {
    _reauthenticating = NO;
    [self request:_pet.visible ? @"companion" : @"companion-menu"];
    return YES;
}

- (void)quit { [NSApp terminate:nil]; }
- (void)manage { [self request:@"manage"]; }
- (void)toggleMenu { [self toggle:@"companion-menu"]; }
- (void)toggle:(NSString *)route {
    _reauthenticating = NO;
    if ([_requested isEqual:route] || (_panel.shown && [_route isEqual:route])) [self dismiss];
    else [self request:route];
}

- (void)dismiss {
    _requested = nil;
    [_page.configuration.userContentController removeScriptMessageHandlerForName:@"kada"];
    [_page stopLoading];
    _page = nil;
    _panel.delegate = nil;
    [_panel close];
    _panel = nil;
}

- (void)popoverDidClose:(NSNotification *)note { [self dismiss]; }

- (void)reportFailure {
    [self dismiss];
    if (_smoke) { fprintf(stderr, "Kada companion failed to start\n"); exit(1); }
    fail([@"请点桌宠重试。后台日志位于 " stringByAppendingString:[self.data stringByAppendingPathComponent:@"daemon.log"]]);
}

// Serialize daemon startup. If a user clicks while it starts, honor their latest choice.
- (void)request:(NSString *)route {
    [self dismiss];
    _requested = route;
    if (_minting) return;
    _minting = YES;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSDictionary *session = mintSession(self.root, self.data);
        dispatch_async(dispatch_get_main_queue(), ^{
            self->_minting = NO;
            if (!self->_requested) return;
            if (!session) { [self reportFailure]; return; }
            NSString *target = self->_requested;
            self->_requested = nil;
            if ([target isEqual:@"startup"]) {
                if (!self->_smoke && (![session[@"firstRun"] boolValue] ||
                    [self->_state[@"introduced"] boolValue] || !self->_pet.visible)) return;
                target = @"companion";
            }
            NSString *login = session[@"url"];
            if (managementRoute(target)) {
                NSString *suffix = [target isEqual:@"manage"] ? @"" : [@"#" stringByAppendingString:target];
                NSURL *url = [NSURL URLWithString:[login stringByAppendingString:suffix]];
                if (![NSWorkspace.sharedWorkspace openURL:url]) [self reportFailure];
            } else {
                [self show:target login:login];
            }
        });
    });
}

- (void)show:(NSString *)route login:(NSString *)login {
    _route = route;
    _port = [NSURL URLWithString:login].port;
    WKWebViewConfiguration *config = [[WKWebViewConfiguration alloc] init];
    config.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
    [config.userContentController addScriptMessageHandler:self name:@"kada"];
    if ([_state[@"hidden"] boolValue]) {
        [config.userContentController addUserScript:[[WKUserScript alloc]
            initWithSource:@"window.kadaPetHidden=true" injectionTime:WKUserScriptInjectionTimeAtDocumentStart
            forMainFrameOnly:YES]];
    }
    _page = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, 360, 420) configuration:config];
    _page.navigationDelegate = self;
    _panel = [[NSPopover alloc] init];
    _panel.behavior = NSPopoverBehaviorTransient;
    _panel.animates = NO;
    _panel.contentViewController = [[NSViewController alloc] init];
    _panel.contentViewController.view = _page;
    _panel.contentSize = _page.frame.size;
    _panel.appearance = [NSAppearance appearanceNamed:NSAppearanceNameAqua];
    _panel.delegate = self;
    if (!_smoke) {
        BOOL menu = [route isEqual:@"companion-menu"];
        NSView *anchor = menu ? _status.button : _pet.contentView;
        [_panel showRelativeToRect:anchor.bounds ofView:anchor preferredEdge:menu ? NSMinYEdge : NSMaxYEdge];
    }
    NSURL *url = [NSURL URLWithString:[NSString stringWithFormat:@"%@#%@", login, route]];
    [_page loadRequest:[NSURLRequest requestWithURL:url]];
}

- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)action
        decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
    BOOL ok = webView == _page && action.targetFrame.mainFrame && localPage(action.request.URL, _port);
    decide(ok ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView *)webView decidePolicyForNavigationResponse:(WKNavigationResponse *)response
        decisionHandler:(void (^)(WKNavigationResponsePolicy))decide {
    BOOL ok = webView == _page && response.forMainFrame && localPage(response.response.URL, _port);
    decide(ok ? WKNavigationResponsePolicyAllow : WKNavigationResponsePolicyCancel);
}

- (void)webView:(WKWebView *)webView didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    if (webView == _page && error.code != NSURLErrorCancelled) [self reportFailure];
}

- (void)webView:(WKWebView *)webView didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    if (webView == _page && error.code != NSURLErrorCancelled) [self reportFailure];
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)webView {
    if (webView == _page) [self reportFailure];
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    if (webView != _page) return;
    if (!_smoke) {
        if (![_state[@"introduced"] boolValue]) {
            _state[@"introduced"] = @YES;
            [self save];
        }
        return;
    }
    [self checkSmoke];
}

// The isolated packaging check uses the actual login, permission prompt, date picker and native close path.
// It never grants consent, opens the browser or writes to the user's clipboard.
- (void)checkSmoke {
    NSArray *steps = @[
        @"location.hash === '#companion' && !!document.querySelector('[data-companion] [data-sync-invite]')",
        @"!!document.querySelector('[data-range-toggle]') && (document.querySelector('[data-range-toggle]').click(),true)",
        @"!!document.querySelector('[data-range-panel]') && (document.querySelector('[data-back]').click(),true)",
        @"!!document.querySelector('[data-sync-invite]') && (document.querySelector('header button:last-child').click(),true)"
    ];
    if (_smokeStep >= steps.count) return;
    [_page evaluateJavaScript:steps[_smokeStep] completionHandler:^(id result, NSError *error) {
        if (error) { [self reportFailure]; return; }
        if ([result boolValue]) self->_smokeStep++;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC / 5), dispatch_get_main_queue(), ^{
            [self checkSmoke];
        });
    }];
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    WKSecurityOrigin *origin = message.frameInfo.securityOrigin;
    if (message.webView != _page || !message.frameInfo.mainFrame || ![origin.protocol isEqual:@"http"] ||
        ![origin.host isEqual:@"127.0.0.1"] || origin.port != _port.integerValue ||
        ![message.body isKindOfClass:NSString.class]) return;
    NSData *data = [message.body dataUsingEncoding:NSUTF8StringEncoding];
    NSDictionary *event = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
    if (![event isKindOfClass:NSDictionary.class] || ![event[@"type"] isEqual:@"window"]) return;
    NSString *action = event[@"action"];
    if (_smoke && ![action isEqual:@"reauth"]) {
        if (_smokeStep >= 3 && [action isEqual:@"close"]) {
            [self dismiss];
            puts("Kada WKWebView login, welcome, date selection and close OK");
            exit(0);
        }
        [self reportFailure];
        return;
    }
    if ([action isEqual:@"reauth"]) {
        if (_reauthenticating) { [self reportFailure]; return; }
        _reauthenticating = YES;
        [self request:_route];
    } else if ([action isEqual:@"close"]) {
        [self dismiss];
    } else if (managementRoute(action)) {
        [self request:action];
    } else if ([action isEqual:@"hide-pet"] || [action isEqual:@"show-pet"]) {
        [self dismiss];
        [self setHidden:[action isEqual:@"hide-pet"]];
        [self save];
    }
}
@end

int main(void) {
    @autoreleasepool {
        NSURL *bundle = NSBundle.mainBundle.bundleURL;
        NSNumber *readOnly = nil;
        [bundle getResourceValue:&readOnly forKey:NSURLVolumeIsReadOnlyKey error:NULL];
        if (readOnly.boolValue || [bundle.path containsString:@"/AppTranslocation/"]) {
            return fail(@"连接 Agent 需要稳定的安装位置。请先把 Kada 拖到「应用程序」，再从那里打开。");
        }
        NSDictionary *env = NSProcessInfo.processInfo.environment;
        NSString *data = env[@"HARNESS_DATA_DIR"] ?: [env[@"HOME"] stringByAppendingPathComponent:@".kada"];
        if (!data.isAbsolutePath) return fail(@"找不到本机数据目录。请使用绝对路径。");
        NSError *error = nil;
        if (![NSFileManager.defaultManager createDirectoryAtPath:data withIntermediateDirectories:YES
                                                   attributes:@{NSFilePosixPermissions:@0700} error:&error]) {
            return fail(error.localizedDescription);
        }
        [NSApplication sharedApplication];
        Kada *delegate __attribute__((objc_precise_lifetime)) = [[Kada alloc] init];
        delegate.data = data;
        delegate.root = [NSBundle.mainBundle.resourceURL URLByAppendingPathComponent:@"kada"];
        NSApp.delegate = delegate;
        [NSApp run];
        return 0;
    }
}
