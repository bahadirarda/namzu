// What macOS says about this application's notifications, read inside the application's own process:
// the system answers only for the program that asks, so a separate program would answer for itself.
// Only the settings are read. Nothing here asks the person for anything or posts a notification.
//
// A Node-API library with no headers of its own to fetch: the three functions it uses are declared
// here and resolved against the host process when it loads. Built by scripts/stage-mac-notification-state.mjs.
#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>

typedef struct napi_env__ *napi_env;
typedef struct napi_value__ *napi_value;
typedef struct napi_callback_info__ *napi_callback_info;
typedef napi_value (*napi_callback)(napi_env, napi_callback_info);
extern int napi_create_string_utf8(napi_env, const char *, size_t, napi_value *);
extern int napi_create_function(napi_env, const char *, size_t, napi_callback, void *, napi_value *);
extern int napi_set_named_property(napi_env, napi_value, const char *, napi_value);

// `denied`, `allowed`, `not-determined`, or `unknown` where the system gives no answer.
static const char *authorization(void) {
	// The centre raises for a process that is not inside an application bundle.
	if (![[NSBundle mainBundle] bundleIdentifier]) return "unknown";
	@try {
		__block UNAuthorizationStatus status = UNAuthorizationStatusNotDetermined;
		dispatch_semaphore_t answered = dispatch_semaphore_create(0);
		[[UNUserNotificationCenter currentNotificationCenter]
			getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
				status = settings.authorizationStatus;
				dispatch_semaphore_signal(answered);
			}];
		// The system answers off the main thread, in milliseconds. A service that hangs says nothing.
		if (dispatch_semaphore_wait(answered, dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC)) != 0)
			return "unknown";
		if (status == UNAuthorizationStatusDenied) return "denied";
		return status == UNAuthorizationStatusNotDetermined ? "not-determined" : "allowed";
	} @catch (NSException *exception) {
		return "unknown";
	}
}

static napi_value read_authorization(napi_env env, napi_callback_info info) {
	@autoreleasepool {
		napi_value answer = NULL;
		napi_create_string_utf8(env, authorization(), (size_t)-1, &answer);
		return answer;
	}
}

__attribute__((visibility("default"))) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
	napi_value read = NULL;
	napi_create_function(env, "read", (size_t)-1, read_authorization, NULL, &read);
	napi_set_named_property(env, exports, "read", read);
	return exports;
}
