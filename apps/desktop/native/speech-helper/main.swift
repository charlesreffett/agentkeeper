import Speech
import AVFoundation

func emit(_ text:String, final:Bool) {
    let json = try! JSONSerialization.data(withJSONObject:["text":text,"final":final])
    FileHandle.standardOutput.write(json + Data([10]))
    if final { exit(0) }
}
let data = FileHandle.standardInput.readDataToEndOfFile()
guard data.count >= 2 else { exit(6) }
let locale = CommandLine.arguments.count > 1 && !CommandLine.arguments[1].isEmpty ? Locale(identifier: CommandLine.arguments[1]) : Locale.current
guard let recognizer = SFSpeechRecognizer(locale:locale) else { exit(2) }
let request = SFSpeechAudioBufferRecognitionRequest()
if CommandLine.arguments.last == "local" && !recognizer.supportsOnDeviceRecognition {exit(5)}
request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition
request.shouldReportPartialResults = true
let format = AVAudioFormat(commonFormat:.pcmFormatInt16,sampleRate:16000,channels:1,interleaved:false)!
let buffer = AVAudioPCMBuffer(pcmFormat:format,frameCapacity:UInt32(data.count/2))!
buffer.frameLength = buffer.frameCapacity
data.copyBytes(to:UnsafeMutableRawBufferPointer(start:buffer.int16ChannelData![0],count:data.count))
var task:SFSpeechRecognitionTask?
SFSpeechRecognizer.requestAuthorization { status in
    guard status == .authorized else { exit(3) }
    task = recognizer.recognitionTask(with:request) { result,error in
        if let result { emit(result.bestTranscription.formattedString,final:result.isFinal) }
        if error != nil { exit(4) }
    }
    request.append(buffer)
    request.endAudio()
}
dispatchMain()
