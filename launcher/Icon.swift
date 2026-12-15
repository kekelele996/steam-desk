import AppKit

// 使用系统手柄符号，与菜单栏图标一致。
let output = URL(fileURLWithPath: CommandLine.arguments[1])
let ink = NSColor(srgbRed: 18/255, green: 63/255, blue: 57/255, alpha: 1)
let lime = NSColor(srgbRed: 196/255, green: 244/255, blue: 115/255, alpha: 1)
let symbol = NSImage(systemSymbolName: "gamecontroller.fill", accessibilityDescription: nil)!
    .withSymbolConfiguration(.init(pointSize: 480, weight: .medium))!

for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let pixels = size * scale
        let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        NSGraphicsContext.saveGraphicsState()
        let context = NSGraphicsContext(bitmapImageRep: bitmap)!
        NSGraphicsContext.current = context
        let factor = CGFloat(pixels) / 1024
        context.cgContext.scaleBy(x: factor, y: factor)
        let frame = NSRect(x: 100, y: 100, width: 824, height: 824)
        let width: CGFloat = 600, height = width * symbol.size.height / symbol.size.width
        symbol.draw(in: NSRect(x: 512 - width / 2, y: 512 - height / 2, width: width, height: height))
        lime.setFill()
        frame.fill(using: .sourceIn)
        let path = NSBezierPath(roundedRect: frame, xRadius: 180, yRadius: 180)
        context.cgContext.setBlendMode(.destinationOver)
        ink.setFill()
        path.fill()
        NSGraphicsContext.restoreGraphicsState()
        let name = "icon_\(size)x\(size)\(scale == 2 ? "@2x" : "").png"
        try bitmap.representation(using: .png, properties: [:])!.write(to: output.appendingPathComponent(name))
    }
}
