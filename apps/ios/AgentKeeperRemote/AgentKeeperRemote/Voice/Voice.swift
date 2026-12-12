import AVFoundation
import Speech
import SwiftUI

@MainActor protocol SpeechToTextEngine: AnyObject {
    func begin(_ result: @escaping (String, Bool) -> Void) async throws -> (AVAudioPCMBuffer) -> Void
    func finish()
    func cancel()
}

@MainActor final class SystemInput: SpeechToTextEngine {
    let request = SFSpeechAudioBufferRecognitionRequest()
    var task: SFSpeechRecognitionTask?
    func begin(_ result: @escaping (String,Bool)->Void) async throws -> (AVAudioPCMBuffer)->Void {
        let status = await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { c.resume(returning:$0) } }
        guard status == .authorized, let recognizer = SFSpeechRecognizer(), recognizer.supportsOnDeviceRecognition else {
            throw APIError.rejected("On-device speech recognition is unavailable. Check language and permissions.")
        }
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = true
        task = recognizer.recognitionTask(with:request) { response,error in
            DispatchQueue.main.async {
                if let response { result(response.bestTranscription.formattedString,response.isFinal) }
                else if error != nil { result("",true) }
            }
        }
        let bufferRequest = request
        return { bufferRequest.append($0) }
    }
    func finish(){request.endAudio()}
    func cancel(){task?.cancel()}
}

@MainActor final class DesktopInput: SpeechToTextEngine {
    let client: APIClient
    var result: ((String,Bool)->Void)?
    var upload: Task<Void,Never>?
    final class Recording { var data = Data() }
    let recording = Recording()
    init(_ client: APIClient){self.client=client}
    func begin(_ result: @escaping (String,Bool)->Void) async throws -> (AVAudioPCMBuffer)->Void {
        self.result=result
        let store = recording
        let format = AVAudioFormat(commonFormat:.pcmFormatInt16,sampleRate:16000,channels:1,interleaved:false)!
        var converter: AVAudioConverter?
        return { input in
            if converter == nil { converter = AVAudioConverter(from:input.format,to:format) }
            let count = Double(input.frameLength)*16000/input.format.sampleRate
            guard let output = AVAudioPCMBuffer(pcmFormat:format,frameCapacity:UInt32(count)+32) else {return}
            var supplied = false
            _ = converter?.convert(to:output,error:nil) { _,status in
                status.pointee = supplied ? .noDataNow : .haveData
                if supplied {return nil}
                supplied = true
                return input
            }
            if store.data.count < 9600000, let samples = output.int16ChannelData {
                store.data.append(Data(bytes:samples[0],count:Int(output.frameLength)*2))
            }
        }
    }
    func finish(){
        upload = Task {
            let text = try? await client.transcribe(recording.data)
            if !Task.isCancelled { result?(text ?? "",true) }
        }
    }
    func cancel(){upload?.cancel()}
}

@MainActor final class Dictation: ObservableObject {
    @Published var listening = false
    @Published var busy = false
    @Published var failure: String?
    private let audio = AVAudioEngine()
    private var engine: SpeechToTextEngine?
    private var generation = UUID()
    func start(_ input: SpeechToTextEngine, result:@escaping (String,Bool)->Void) async {
        guard !busy else {return}
        busy = true
        failure = nil
        engine = input
        let id = generation
        do {
            guard await AVAudioApplication.requestRecordPermission() else {throw APIError.rejected("Microphone access required.")}
            guard generation == id else {return}
            let receive = try await input.begin { [weak self] text,final in
                guard let self,self.generation == id else {return}
                if final { self.cancel() }
                if final && text.isEmpty {self.failure = "No transcript. Check voice settings."}
                else {result(text,final)}
            }
            guard generation == id else {input.cancel();return}
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playAndRecord,mode:.voiceChat,options:[.defaultToSpeaker,.allowBluetooth])
            try session.setActive(true)
            let node = audio.inputNode
            guard node.outputFormat(forBus:0).sampleRate > 0 else {throw APIError.rejected("No microphone.")}
            node.installTap(onBus:0,bufferSize:1024,format:nil) { buffer,_ in receive(buffer) }
            listening = true
            try audio.start()
        } catch {
            if generation == id {failure = error.localizedDescription;cancel()}
        }
    }
    func stop(){
        guard listening else {return}
        audio.stop()
        audio.inputNode.removeTap(onBus:0)
        listening = false
        try? AVAudioSession.sharedInstance().setActive(false,options:.notifyOthersOnDeactivation)
    }
    func finish(){stop();engine?.finish()}
    func cancel(){generation = UUID();stop();engine?.cancel();engine = nil;busy = false}
}
