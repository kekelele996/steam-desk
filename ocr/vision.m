#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>
#import <Vision/Vision.h>
#import <dispatch/dispatch.h>

// 用主读数定位右侧价格列，只复读价格左边的商品区域。超时仍使用整图结果。
static NSArray<VNRecognizedTextObservation *> *reviewTitles(VNImageRequestHandler *handler,
                                                           VNRecognizeTextRequest *first) {
    CGRect prices = CGRectNull;
    int count = 0;
    for (VNRecognizedTextObservation *box in first.results) {
        if (CGRectGetMinX(box.boundingBox) < 0.55) continue;
        NSString *s = [box topCandidates:1].firstObject.string;
        if (![s hasPrefix:@"¥"] && ![s hasPrefix:@"￥"] && ![s hasPrefix:@"CNY"]) continue;
        prices = CGRectUnion(prices, box.boundingBox);
        count++;
    }
    if (count < 2) return @[];
    VNRecognizeTextRequest *review = [VNRecognizeTextRequest new];
    review.recognitionLevel = VNRequestTextRecognitionLevelAccurate;
    review.recognitionLanguages = first.recognitionLanguages;
    review.usesLanguageCorrection = NO;
    CGRect area = CGRectMake(0, CGRectGetMinY(prices) - 0.02, CGRectGetMinX(prices), prices.size.height + 0.04);
    review.regionOfInterest = CGRectIntersection(area, CGRectMake(0, 0, 1, 1));
    dispatch_semaphore_t done = dispatch_semaphore_create(0);
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        @autoreleasepool { [handler performRequests:@[review] error:NULL]; }
        dispatch_semaphore_signal(done);
    });
    if (dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC))) return @[];
    return review.results ?: @[];
}

// 每张图片在独立进程中处理，只返回识别出的文字。
int main(int argc, const char *argv[]) {
    @autoreleasepool {
        NSData *data = [[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile];
        CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)data, NULL);
        if (!source) return 1;
        NSDictionary *info = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source, 0, NULL));
        double w = [info[(__bridge NSString *)kCGImagePropertyPixelWidth] doubleValue];
        double h = [info[(__bridge NSString *)kCGImagePropertyPixelHeight] doubleValue];
        if (w < 1 || h < 1 || w > 20000 || h > 20000 || w * h > 40000000) {
            CFRelease(source);
            return 1;
        }
        NSDictionary *options = @{
            (__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
            (__bridge NSString *)kCGImageSourceCreateThumbnailWithTransform: @YES,
            (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize: @4096,
        };
        CGImageRef image = CGImageSourceCreateThumbnailAtIndex(source, 0, (__bridge CFDictionaryRef)options);
        CFRelease(source);
        if (!image) return 1;

        VNRecognizeTextRequest *request = [VNRecognizeTextRequest new];
        request.recognitionLevel = VNRequestTextRecognitionLevelAccurate;
        request.recognitionLanguages = @[@"zh-Hans", @"en-US"];
        // 关闭拼写纠正，以免改动账号、游戏名和数字。
        request.usesLanguageCorrection = NO;
        VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCGImage:image options:@{}];
        CGImageRelease(image);
        if (![handler performRequests:@[request] error:NULL]) return 1;

        NSArray<VNRecognizedTextObservation *> *second = argc == 2 && strcmp(argv[1], "--refine") == 0
            ? reviewTitles(handler, request) : @[];

        // Vision 可能按列返回结果。按文字框的纵向中心重建同一行，避免把
        // 第一款的单价读成最终实付。中心不齐的两行不作推断。
        NSArray *ordered = [request.results sortedArrayUsingComparator:^NSComparisonResult(VNRecognizedTextObservation *a, VNRecognizedTextObservation *b) {
            return [@(CGRectGetMidY(b.boundingBox)) compare:@(CGRectGetMidY(a.boundingBox))];
        }];
        NSMutableArray<NSMutableArray<VNRecognizedTextObservation *> *> *rows = [NSMutableArray array];
        for (VNRecognizedTextObservation *box in ordered) {
            NSMutableArray *row = rows.lastObject;
            VNRecognizedTextObservation *first = row.firstObject;
            if (!first || fabs(CGRectGetMidY(first.boundingBox) - CGRectGetMidY(box.boundingBox)) >
                0.42 * MIN(CGRectGetHeight(first.boundingBox), CGRectGetHeight(box.boundingBox))) {
                row = [NSMutableArray array];
                [rows addObject:row];
            }
            [row addObject:box];
        }
        // 确认代码只用来识别页面类型，保留栏目名，丢弃该行的值。
        NSRegularExpression *privateLabel = [NSRegularExpression regularExpressionWithPattern:
            @"(?:[确確]\\s*[认認]\\s*(?:代\\s*)?[码碼]|confirmation\\s*(?:code|number))"
            options:NSRegularExpressionCaseInsensitive error:nil];
        NSMutableArray *lines = [NSMutableArray array];
        for (NSMutableArray *row in rows) {
            [row sortUsingComparator:^NSComparisonResult(VNRecognizedTextObservation *a, VNRecognizedTextObservation *b) {
                return [@(CGRectGetMinX(a.boundingBox)) compare:@(CGRectGetMinX(b.boundingBox))];
            }];
            NSMutableArray *parts = [NSMutableArray array];
            NSMutableString *label = [NSMutableString string];
            for (VNRecognizedTextObservation *box in row) {
                NSArray<VNRecognizedText *> *readings = [box topCandidates:3];
                NSString *text = readings.firstObject.string;
                if (!text.length) continue;
                [label appendString:text];
                if ([privateLabel firstMatchInString:label options:0 range:NSMakeRange(0,label.length)]) {
                    [parts removeAllObjects];
                    [parts addObject:@[@0, @"确认代码"]];
                    break;
                }
                NSMutableOrderedSet<NSString *> *alternatives = [NSMutableOrderedSet orderedSet];
                for (VNRecognizedText *candidate in readings) {
                    if (candidate.confidence >= 0.5) [alternatives addObject:candidate.string];
                }
                for (VNRecognizedTextObservation *other in second) {
                    CGRect a = box.boundingBox, b = other.boundingBox;
                    CGRect overlap = CGRectIntersection(a, b);
                    if (CGRectIsEmpty(overlap) || overlap.size.width * overlap.size.height <
                        0.8 * MAX(a.size.width * a.size.height, b.size.width * b.size.height)) continue;
                    VNRecognizedText *candidate = [other topCandidates:1].firstObject;
                    if (candidate.confidence >= 0.5) [alternatives addObject:candidate.string];
                }
                [alternatives removeObject:text];
                [parts addObject:@[@(CGRectGetMinX(box.boundingBox)), text, alternatives.array]];
            }
            if (parts.count) [lines addObject:parts];
        }
        NSData *result = [NSJSONSerialization dataWithJSONObject:lines options:0 error:nil];
        if (!result) return 1;
        [[NSFileHandle fileHandleWithStandardOutput] writeData:result];
        return 0;
    }
}
