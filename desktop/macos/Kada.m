#import <AppKit/AppKit.h>

// Only a Finder entry point. The CLI owns startup, authentication and browser sessions.
static int fail(NSString *message) {
    if ([NSProcessInfo.processInfo.arguments containsObject:@"--no-alert"]) {
        fprintf(stderr, "%s\n", message.UTF8String);
    } else {
        [NSApplication.sharedApplication activateIgnoringOtherApps:YES];
        NSAlert *alert = [[NSAlert alloc] init];
        alert.messageText = @"Kada 无法打开";
        alert.informativeText = message;
        [alert runModal];
    }
    return 1;
}

int main(void) {
    @autoreleasepool {
        NSURL *bundle = NSBundle.mainBundle.bundleURL;
        NSNumber *readOnly = nil;
        [bundle getResourceValue:&readOnly forKey:NSURLVolumeIsReadOnlyKey error:nil];
        if (readOnly.boolValue || [bundle.path containsString:@"/AppTranslocation/"]) {
            return fail(@"工具连接需要稳定的安装位置。请先把 Kada 拖到「应用程序」，再从那里打开。");
        }

        NSURL *root = [NSBundle.mainBundle.resourceURL URLByAppendingPathComponent:@"kada"];
        NSURL *runtime = [root URLByAppendingPathComponent:@"runtime"];
        NSMutableDictionary *env = NSProcessInfo.processInfo.environment.mutableCopy;
        NSString *data = env[@"HARNESS_DATA_DIR"] ?: [env[@"HOME"] stringByAppendingPathComponent:@".kada"];
        if (!data.isAbsolutePath) return fail(@"找不到本机数据目录。请使用绝对路径。");
        NSError *error = nil;
        if (![NSFileManager.defaultManager createDirectoryAtPath:data withIntermediateDirectories:YES
                                                   attributes:@{NSFilePosixPermissions:@0700} error:&error]) {
            return fail(error.localizedDescription);
        }
        // Do not load Node startup hooks or project-local configuration from the launch directory.
        [env removeObjectsForKeys:@[@"NODE_OPTIONS", @"NODE_PATH"]];
        env[@"HARNESS_DATA_DIR"] = data;
        env[@"PATH"] = [NSString stringWithFormat:@"%@:%@:/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin",
                                    runtime.path, env[@"PATH"] ?: @"/usr/bin:/bin"];
        NSTask *task = [[NSTask alloc] init];
        task.executableURL = [runtime URLByAppendingPathComponent:@"node"];
        task.arguments = @[[root URLByAppendingPathComponent:@"dist/cli.js"].path, @"ui", @"--no-env-file"];
        task.environment = env;
        task.currentDirectoryURL = [NSURL fileURLWithPath:data isDirectory:YES];
        NSPipe *errors = [NSPipe pipe];
        task.standardError = errors;
        if (![task launchAndReturnError:&error]) return fail(error.localizedDescription);
        NSData *log = errors.fileHandleForReading.readDataToEndOfFile;
        [task waitUntilExit];
        if (task.terminationStatus == 0) return 0;
        NSString *reason = [[NSString alloc] initWithData:log encoding:NSUTF8StringEncoding];
        return fail(reason.length ? reason : [@"请查看本机日志 " stringByAppendingString:[data stringByAppendingPathComponent:@"daemon.log"]]);
    }
}
