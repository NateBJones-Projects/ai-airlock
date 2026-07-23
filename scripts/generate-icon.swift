import AppKit
import Foundation

private let fileManager = FileManager.default
private let projectRoot = URL(fileURLWithPath: fileManager.currentDirectoryPath)
private let iconsetURL = projectRoot.appendingPathComponent("build/icon.iconset", isDirectory: true)

private func color(_ red: CGFloat, _ green: CGFloat, _ blue: CGFloat) -> NSColor {
  NSColor(deviceRed: red / 255, green: green / 255, blue: blue / 255, alpha: 1)
}

private func renderIcon(pixelSize: Int, destination: URL) throws {
  guard let bitmap = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: pixelSize,
    pixelsHigh: pixelSize,
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
  ), let context = NSGraphicsContext(bitmapImageRep: bitmap) else {
    throw NSError(domain: "AI Airlock Icon", code: 1)
  }

  let size = CGFloat(pixelSize)
  bitmap.size = NSSize(width: size, height: size)
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = context
  context.imageInterpolation = .high
  context.shouldAntialias = true

  let background = NSBezierPath(
    roundedRect: NSRect(x: 0, y: 0, width: size, height: size),
    xRadius: size * 0.22,
    yRadius: size * 0.22
  )
  color(243, 245, 244).setFill()
  background.fill()

  let inset = size * 0.065
  let panel = NSBezierPath(
    roundedRect: NSRect(x: inset, y: inset, width: size - inset * 2, height: size - inset * 2),
    xRadius: size * 0.18,
    yRadius: size * 0.18
  )
  color(251, 252, 251).setFill()
  panel.fill()
  color(207, 214, 211).setStroke()
  panel.lineWidth = max(1, size * 0.012)
  panel.stroke()

  let center = CGPoint(x: size * 0.5, y: size * 0.47)
  func circle(radius: CGFloat) -> NSBezierPath {
    NSBezierPath(ovalIn: NSRect(
      x: center.x - radius,
      y: center.y - radius,
      width: radius * 2,
      height: radius * 2
    ))
  }

  let outer = circle(radius: size * 0.285)
  color(23, 33, 30).setStroke()
  outer.lineWidth = max(1, size * 0.018)
  outer.stroke()

  let inner = circle(radius: size * 0.205)
  color(174, 185, 181).setStroke()
  inner.lineWidth = max(1, size * 0.012)
  inner.stroke()

  let cobaltStem = NSBezierPath()
  cobaltStem.move(to: CGPoint(x: center.x, y: center.y + size * 0.01))
  cobaltStem.line(to: CGPoint(x: center.x, y: size * 0.84))
  cobaltStem.lineCapStyle = .round
  cobaltStem.lineWidth = max(1, size * 0.025)
  color(40, 88, 255).setStroke()
  cobaltStem.stroke()

  let core = circle(radius: size * 0.075)
  color(23, 33, 30).setFill()
  core.fill()

  let status = NSBezierPath(ovalIn: NSRect(
    x: center.x + size * 0.245,
    y: center.y - size * 0.18,
    width: size * 0.045,
    height: size * 0.045
  ))
  color(40, 88, 255).setFill()
  status.fill()

  NSGraphicsContext.restoreGraphicsState()
  guard let data = bitmap.representation(using: .png, properties: [:]) else {
    throw NSError(domain: "AI Airlock Icon", code: 2)
  }
  try data.write(to: destination, options: .atomic)
}

try fileManager.createDirectory(at: iconsetURL, withIntermediateDirectories: true)
let outputs: [(String, Int)] = [
  ("icon_16x16.png", 16),
  ("icon_16x16@2x.png", 32),
  ("icon_32x32.png", 32),
  ("icon_32x32@2x.png", 64),
  ("icon_128x128.png", 128),
  ("icon_128x128@2x.png", 256),
  ("icon_256x256.png", 256),
  ("icon_256x256@2x.png", 512),
  ("icon_512x512.png", 512),
  ("icon_512x512@2x.png", 1024)
]

for (filename, pixelSize) in outputs {
  try renderIcon(pixelSize: pixelSize, destination: iconsetURL.appendingPathComponent(filename))
}

print("Generated \(outputs.count) Airlock icon assets in \(iconsetURL.path)")
