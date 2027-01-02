import AppKit

let chinese = "思念跟影子在傍晚一起被拉长"
let japanese = "今ならば 意味も素直にわかるよ"
var rows: [(String, CTLine)] = []
for weight in [("regular", NSFont.Weight.regular), ("medium", .medium), ("semibold", .semibold), ("bold", .bold), ("heavy", .heavy)] {
  for (text, language) in [(chinese, nil), (chinese, "zh-Hans"), (japanese, nil), (japanese, "ja")] as [(String, String?)] {
    var attributes: [NSAttributedString.Key: Any] = [
      .font: NSFont.systemFont(ofSize: 46, weight: weight.1), .foregroundColor: NSColor.black,
    ]
    if let language { attributes[NSAttributedString.Key(kCTLanguageAttributeName as String)] = language }
    let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attributes))
    var names: [String] = []
    for run in CTLineGetGlyphRuns(line) as! [CTRun] {
      let font = (CTRunGetAttributes(run) as NSDictionary)[kCTFontAttributeName] as! CTFont
      let traits = CTFontCopyTraits(font) as NSDictionary
      let name = "\(CTFontCopyPostScriptName(font)) family=\(CTFontCopyFamilyName(font)) w=\(traits[kCTFontWeightTrait] ?? "") var=\(CTFontCopyVariation(font) as NSDictionary? ?? [:])"
        .replacingOccurrences(of: "\n", with: "")
      if !names.contains(name) { names.append(name) }
    }
    print("NATIVE \(weight.0) width=\(CTLineGetTypographicBounds(line, nil, nil, nil)) \(language ?? "-") \(text.prefix(3)) | \(names.joined(separator: " + "))")
    rows.append(("\(weight.0) \(language ?? "-")", line))
  }
}
for size in [11, 13, 15, 24, 46] as [CGFloat] {
  for (name, weight) in [("regular", NSFont.Weight.regular), ("medium", .medium), ("semibold", .semibold), ("bold", .bold), ("heavy", .heavy)] {
    let font = NSFont.systemFont(ofSize: size, weight: weight)
    let line = CTLineCreateWithAttributedString(
      NSAttributedString(string: "Dakishimeru Hanabira 0:55", attributes: [.font: font, .foregroundColor: NSColor.black]))
    print("NATIVE \(name) \(size) en width=\(CTLineGetTypographicBounds(line, nil, nil, nil)) | \(font.fontName) var=\(CTFontCopyVariation(font) as NSDictionary? ?? [:])".replacingOccurrences(of: "\n", with: ""))
    rows.append(("\(name) \(size)", line))
  }
}
let size = (width: 1000, row: 64)
let context = CGContext(
  data: nil, width: size.width * 2, height: size.row * rows.count * 2, bitsPerComponent: 8, bytesPerRow: 0,
  space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
context.setFillColor(.white)
context.fill(CGRect(x: 0, y: 0, width: 4000, height: 10000))
context.scaleBy(x: 2, y: 2)
for (index, row) in rows.enumerated() {
  let y = CGFloat(size.row * (rows.count - 1 - index) + 16)
  context.textPosition = CGPoint(x: 260, y: y)
  CTLineDraw(row.1, context)
  context.textPosition = CGPoint(x: 8, y: y)
  CTLineDraw(CTLineCreateWithAttributedString(NSAttributedString(string: row.0, attributes: [.font: NSFont.systemFont(ofSize: 15)])), context)
}
try NSBitmapImageRep(cgImage: context.makeImage()!).representation(using: .png, properties: [:])!
  .write(to: URL(fileURLWithPath: "font-test-native.png"))
