import AppKit

let chinese = "思念跟影子在傍晚一起被拉长"
let japanese = "今ならば意味も素直にわかるよ"
let weights = [("regular", NSFont.Weight.regular), ("medium", .medium), ("semibold", .semibold), ("bold", .bold), ("heavy", .heavy)]
func line(_ text: String, _ size: CGFloat, _ weight: NSFont.Weight, _ language: String?) -> CTLine {
  var attributes: [NSAttributedString.Key: Any] = [
    .font: NSFont.systemFont(ofSize: size, weight: weight), .foregroundColor: NSColor.black,
  ]
  if let language { attributes[NSAttributedString.Key(kCTLanguageAttributeName as String)] = language }
  return CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attributes))
}
for size in [11, 12, 13, 14, 15, 17, 20, 22, 24, 28, 32, 38, 46, 60, 80] as [CGFloat] {
  let widths = [(chinese, nil), (japanese, "ja"), ("かなかなカナカナ", "ja"), ("意味素直意味素直", "ja")] as [(String, String?)]
  print("NATIVE size=\(size)", widths.map { text, language in
    String(format: "%.4f", CTLineGetTypographicBounds(line(text, size, .bold, language), nil, nil, nil) / Double(size) / Double(text.count))
  }.joined(separator: " "))
}
func run(_ text: String, _ language: String?) -> CTFont {
  let first = (CTLineGetGlyphRuns(line(text, 46, .bold, language)) as! [CTRun])[0]
  return (CTRunGetAttributes(first) as NSDictionary)[kCTFontAttributeName] as! CTFont
}
for font in [run(chinese, nil), run(japanese, "ja")] {
  let url = CTFontCopyAttribute(font, kCTFontURLAttribute) as? URL
  let tables = CTFontCopyAvailableTables(font, [])!
  let tags = (0..<CFArrayGetCount(tables)).map { UInt32(UInt(bitPattern: CFArrayGetValueAtIndex(tables, $0))) }
  print("NATIVE FILE", url?.path ?? "-", tags.map { tag in String((0..<4).map { Character(UnicodeScalar(UInt8(tag >> (24 - 8 * $0) & 255))) }) })
}
var rows: [(String, CTLine)] = []
for weight in weights {
  rows.append((weight.0, line(chinese, 46, weight.1, nil)))
  rows.append((weight.0, line(japanese, 46, weight.1, "ja")))
}
let context = CGContext(
  data: nil, width: 2000, height: 128 * rows.count, bitsPerComponent: 8, bytesPerRow: 0,
  space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
context.setFillColor(.white)
context.fill(CGRect(x: 0, y: 0, width: 4000, height: 10000))
context.scaleBy(x: 2, y: 2)
for (index, row) in rows.enumerated() {
  let y = CGFloat(64 * (rows.count - 1 - index) + 16)
  context.textPosition = CGPoint(x: 260, y: y)
  CTLineDraw(row.1, context)
  context.textPosition = CGPoint(x: 8, y: y)
  CTLineDraw(line(row.0, 15, .regular, nil), context)
}
try NSBitmapImageRep(cgImage: context.makeImage()!).representation(using: .png, properties: [:])!
  .write(to: URL(fileURLWithPath: "font-test-native.png"))
