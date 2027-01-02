import AppKit

let chinese = "思念跟影子在傍晚一起被拉长"
let japanese = "今ならば意味も素直にわかるよ"
let weights = [("regular", NSFont.Weight.regular), ("medium", .medium), ("semibold", .semibold), ("bold", .bold), ("heavy", .heavy)]
func line(_ text: String, _ size: CGFloat, _ weight: NSFont.Weight, _ language: String?) -> CTLine {
  var attributes: [NSAttributedString.Key: Any] = [
    .font: NSFont.systemFont(ofSize: size, weight: weight), .foregroundColor: NSColor.white,
  ]
  if let language { attributes[NSAttributedString.Key(kCTLanguageAttributeName as String)] = language }
  return CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attributes))
}
var rows: [(String, CTLine)] = []
let english = "Painting over shadows 0:55"
for size in [46, 20, 15] as [CGFloat] {
  for weight in [weights[0], weights[1], weights[3]] {
    for (text, language) in [(english, nil), (chinese, nil), (japanese, "ja")] as [(String, String?)] {
      rows.append(("\(weight.0) \(Int(size))", line(text, size, weight.1, language)))
    }
  }
}
let context = CGContext(
  data: nil, width: 2000, height: 128 * rows.count, bitsPerComponent: 8, bytesPerRow: 0,
  space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
context.setFillColor(CGColor(srgbRed: 0.4, green: 0.2, blue: 0.2, alpha: 1))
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
