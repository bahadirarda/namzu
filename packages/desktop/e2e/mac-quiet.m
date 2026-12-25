// The half of the quiet Mac run that JavaScript cannot reach (mac-quiet.mjs builds it, mac-quiet-preload.cjs
// loads it into the main process of the app under test). It changes AppKit in that one process only:
// every window the app or the browser engine makes (tooltips, menus and panels included) is transparent,
// lets the pointer through and never becomes key; the app never activates; there is no status item, menu,
// system dialog, banner, sound or permission question; and the clipboard is a private one.
// NAMZU_E2E_SHOW_WINDOWS=1 leaves windows visible and activation alone; the rest stays.
#import <AVFoundation/AVFoundation.h>
#import <AppKit/AppKit.h>
#import <Security/Security.h>
#import <UserNotifications/UserNotifications.h>
#import <objc/runtime.h>

// Replace `selector` on `cls` with `block`; returns the implementation it replaced.
static IMP replace(Class cls, SEL selector, id block) {
	Method method = class_getInstanceMethod(cls, selector);
	if (!method) return NULL;
	IMP before = method_getImplementation(method);
	IMP mine = imp_implementationWithBlock(block);
	if (!class_addMethod(cls, selector, mine, method_getTypeEncoding(method))) method_setImplementation(method, mine);
	return before;
}

static void unseenWindows(void) {
	Class window = [NSWindow class];

	static IMP alpha;
	alpha = replace(window, @selector(setAlphaValue:), ^(NSWindow *self, CGFloat value) {
		((void (*)(id, SEL, CGFloat))alpha)(self, @selector(setAlphaValue:), 0);
	});
	static IMP pointer;
	pointer = replace(window, @selector(setIgnoresMouseEvents:), ^(NSWindow *self, BOOL value) {
		((void (*)(id, SEL, BOOL))pointer)(self, @selector(setIgnoresMouseEvents:), YES);
	});
	void (^hide)(NSWindow *) = ^(NSWindow *self) {
		[self setAlphaValue:0];
		[self setIgnoresMouseEvents:YES];
		[self setHasShadow:NO];
	};

	// The app learns that a window was shown or hidden from occlusion notifications, and a locked screen or a
	// transparent window sends none: say "visible" for a window that is ordered in, and announce each change.
	replace(window, @selector(occlusionState), ^NSWindowOcclusionState(NSWindow *self) {
		// 0x2000 is the second bit a visible window carries; the app asks for both.
		return self.visible ? NSWindowOcclusionStateVisible | 0x2000 : 0;
	});
	static char told;
	void (^announce)(NSWindow *) = ^(NSWindow *self) {
		dispatch_async(dispatch_get_main_queue(), ^{
			BOOL now = self.visible;
			if (now == [objc_getAssociatedObject(self, &told) boolValue]) return;
			objc_setAssociatedObject(self, &told, @(now), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
			[NSNotificationCenter.defaultCenter postNotificationName:NSWindowDidChangeOcclusionStateNotification object:self];
		});
	};

	static IMP create;
	SEL init = @selector(initWithContentRect:styleMask:backing:defer:);
	create = replace(window, init, ^id(__unsafe_unretained NSWindow *self, NSRect rect, NSWindowStyleMask style,
		NSBackingStoreType backing, BOOL defer) {
		NSWindow *made = ((id (*)(id, SEL, NSRect, NSWindowStyleMask, NSBackingStoreType, BOOL))create)(
			self, init, rect, style, backing, defer);
		if (made) hide(made);
		return made;
	});
	// Every way onto the screen hides first, for a window that was not made through the initialiser above.
	static IMP order;
	order = replace(window, @selector(orderWindow:relativeTo:), ^(NSWindow *self, NSWindowOrderingMode mode, NSInteger other) {
		hide(self);
		((void (*)(id, SEL, NSWindowOrderingMode, NSInteger))order)(self, @selector(orderWindow:relativeTo:), mode, other);
		announce(self);
	});
	static IMP front;
	front = replace(window, @selector(orderFront:), ^(NSWindow *self, id sender) {
		hide(self);
		((void (*)(id, SEL, id))front)(self, @selector(orderFront:), sender);
		announce(self);
	});
	static IMP regardless;
	regardless = replace(window, @selector(orderFrontRegardless), ^(NSWindow *self) {
		hide(self);
		((void (*)(id, SEL))regardless)(self, @selector(orderFrontRegardless));
		announce(self);
	});
	static IMP out;
	out = replace(window, @selector(orderOut:), ^(NSWindow *self, id sender) {
		((void (*)(id, SEL, id))out)(self, @selector(orderOut:), sender);
		announce(self);
	});
	// Never key or main: a panel that becomes key would take the person's typing without activating the app.
	replace(window, @selector(makeKeyAndOrderFront:), ^(NSWindow *self, id sender) {
		[self orderFront:sender];
	});
	replace(window, @selector(makeKeyWindow), ^(NSWindow *self) {});
	replace(window, @selector(makeMainWindow), ^(NSWindow *self) {});
	// A new Space and a thumbnail in the Dock are both seen.
	replace(window, @selector(toggleFullScreen:), ^(NSWindow *self, id sender) {});
	replace(window, @selector(miniaturize:), ^(NSWindow *self, id sender) {});

	Class application = [NSApplication class];
	replace(application, @selector(activateIgnoringOtherApps:), ^(NSApplication *self, BOOL force) {});
	replace(application, NSSelectorFromString(@"activate"), ^(NSApplication *self) {});
	replace(application, @selector(requestUserAttention:), ^NSInteger(NSApplication *self, NSRequestUserAttentionType type) {
		return 0;
	});
	static IMP policy;
	policy = replace(application, @selector(setActivationPolicy:), ^BOOL(NSApplication *self, NSApplicationActivationPolicy wanted) {
		return ((BOOL (*)(id, SEL, NSApplicationActivationPolicy))policy)(
			self, @selector(setActivationPolicy:), NSApplicationActivationPolicyAccessory);
	});
	replace([NSRunningApplication class], @selector(activateWithOptions:),
		^BOOL(NSRunningApplication *self, NSApplicationActivationOptions options) { return NO; });

	// The person's pointer keeps its shape.
	replace([NSCursor class], @selector(set), ^(NSCursor *self) {});
	replace([NSCursor class], @selector(push), ^(NSCursor *self) {});
}

static void privateClipboard(void) {
	NSString *mine = [NSString stringWithFormat:@"namzu-e2e-%d", getpid()];
	Class meta = object_getClass([NSPasteboard class]);
	static IMP named;
	named = replace(meta, @selector(pasteboardWithName:), ^NSPasteboard *(id self, NSString *name) {
		if ([name isEqualToString:NSPasteboardNameGeneral] || [name isEqualToString:NSPasteboardNameFind])
			name = [mine stringByAppendingString:name];
		return ((id (*)(id, SEL, NSString *))named)(self, @selector(pasteboardWithName:), name);
	});
	replace(meta, @selector(generalPasteboard), ^NSPasteboard *(id self) {
		return [NSPasteboard pasteboardWithName:NSPasteboardNameGeneral];
	});
}

static void nothingFromTheSystem(void) {
	// No menu bar item, no menu, no pop-up list.
	static IMP item;
	item = replace([NSStatusBar class], @selector(statusItemWithLength:), ^NSStatusItem *(NSStatusBar *self, CGFloat length) {
		NSStatusItem *made = ((id (*)(id, SEL, CGFloat))item)(self, @selector(statusItemWithLength:), length);
		made.visible = NO;
		return made;
	});
	static IMP visible;
	visible = replace([NSStatusItem class], @selector(setVisible:), ^(NSStatusItem *self, BOOL value) {
		((void (*)(id, SEL, BOOL))visible)(self, @selector(setVisible:), NO);
	});
	replace(object_getClass([NSMenu class]), @selector(popUpContextMenu:withEvent:forView:),
		^(id self, NSMenu *menu, NSEvent *event, NSView *view) {});
	replace([NSMenu class], @selector(popUpMenuPositioningItem:atLocation:inView:),
		^BOOL(NSMenu *self, NSMenuItem *picked, NSPoint at, NSView *view) { return NO; });
	replace([NSPopUpButtonCell class], @selector(performClickWithFrame:inView:),
		^(NSPopUpButtonCell *self, NSRect frame, NSView *view) {});

	// Every system question is answered "cancel" without being shown.
	replace([NSAlert class], @selector(runModal), ^NSModalResponse(NSAlert *self) { return NSModalResponseCancel; });
	replace([NSAlert class], @selector(beginSheetModalForWindow:completionHandler:),
		^(NSAlert *self, NSWindow *parent, void (^done)(NSModalResponse)) {
			if (done) dispatch_async(dispatch_get_main_queue(), ^{ done(NSModalResponseCancel); });
		});
	for (Class panel in @[ [NSSavePanel class], [NSOpenPanel class] ]) {
		replace(panel, @selector(runModal), ^NSModalResponse(NSSavePanel *self) { return NSModalResponseCancel; });
		replace(panel, @selector(beginWithCompletionHandler:), ^(NSSavePanel *self, void (^done)(NSModalResponse)) {
			if (done) dispatch_async(dispatch_get_main_queue(), ^{ done(NSModalResponseCancel); });
		});
		replace(panel, @selector(beginSheetModalForWindow:completionHandler:),
			^(NSSavePanel *self, NSWindow *parent, void (^done)(NSModalResponse)) {
				if (done) dispatch_async(dispatch_get_main_queue(), ^{ done(NSModalResponseCancel); });
			});
	}

	// No banner, sound, keychain question or microphone and camera question.
	replace([UNUserNotificationCenter class], @selector(addNotificationRequest:withCompletionHandler:),
		^(id self, UNNotificationRequest *request, void (^done)(NSError *)) {
			if (done) done(nil);
		});
	replace([UNUserNotificationCenter class], @selector(requestAuthorizationWithOptions:completionHandler:),
		^(id self, UNAuthorizationOptions options, void (^done)(BOOL, NSError *)) {
			if (done) done(NO, nil);
		});
	replace([NSSound class], @selector(play), ^BOOL(NSSound *self) { return NO; });
	replace(object_getClass([AVCaptureDevice class]), @selector(requestAccessForMediaType:completionHandler:),
		^(id self, AVMediaType type, void (^done)(BOOL)) {
			if (done) done(NO);
		});
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
	SecKeychainSetUserInteractionAllowed(false);
#pragma clang diagnostic pop
}

__attribute__((constructor)) static void quiet(void) {
	@autoreleasepool {
		const char *show = getenv("NAMZU_E2E_SHOW_WINDOWS");
		if (!show || strcmp(show, "1") != 0) unseenWindows();
		privateClipboard();
		nothingFromTheSystem();
	}
}

// Lets `process.dlopen` take this library as a Node add-on that exports nothing.
__attribute__((visibility("default"))) void *napi_register_module_v1(void *env, void *exports) { return exports; }
