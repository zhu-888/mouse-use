import Foundation
import Vision
import ImageIO

// The process stays alive between screenshots. One base64 PNG per line in,
// one JSON reply per line out. Vision coordinates start at bottom left.
struct Word: Encodable {
    let text: String
    let x: Double
    let y: Double
}
struct Reply: Encodable {
    var words: [Word] = []
    var error: String? = nil
}
let encoder = JSONEncoder()
while let line = readLine() {
    let reply: Reply = autoreleasepool {
        guard let data = Data(base64Encoded: line),
              let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
            return Reply(error: "Invalid screenshot")
        }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["en-US"]
        request.usesLanguageCorrection = false
        do {
            try VNImageRequestHandler(cgImage: image).perform([request])
            let words: [Word] = (request.results ?? []).compactMap { observation in
                guard let candidate = observation.topCandidates(1).first else { return nil }
                let rect = observation.boundingBox
                return Word(text: candidate.string,
                            x: rect.midX * Double(image.width),
                            y: (1 - rect.midY) * Double(image.height))
            }
            return Reply(words: words)
        } catch {
            return Reply(error: String(describing: error))
        }
    }
    do {
        let encoded = try encoder.encode(reply)
        FileHandle.standardOutput.write(encoded)
        FileHandle.standardOutput.write(Data([10]))
    } catch {
        break
    }
}
