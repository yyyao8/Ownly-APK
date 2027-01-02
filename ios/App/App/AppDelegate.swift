import UIKit
import Capacitor
import Security
import Network
#if OWNLY_WIDGET
import WidgetKit
#endif
import BackgroundTasks
import WebKit

class OwnlyController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(OwnlyService())
        bridge?.registerPluginInstance(SessionVault())
        bridge?.registerPluginInstance(OwnlyWidget())
        bridge?.registerPluginInstance(OwnlyDocuments())
        #if targetEnvironment(simulator)
        if ProcessInfo.processInfo.environment["OWNLY_TEST"] != nil,
           let script = try? String(contentsOfFile: Bundle.main.path(forResource:"Probe",ofType:"js") ?? "", encoding:.utf8) {
            let site=ProcessInfo.processInfo.environment["OWNLY_TEST"]!
            webView?.configuration.userContentController.add(Reporter(),name:"report")
            webView?.configuration.userContentController.addUserScript(WKUserScript(source:"window.probeSite='"+site+"';"+script,injectionTime:.atDocumentStart,forMainFrameOnly:true))
        }
        #endif
    }
}

private func methods(_ names: String...) -> [CAPPluginMethod] {
    names.map { CAPPluginMethod(name:$0,returnType:CAPPluginReturnPromise) }
}
@objc(SessionVault)
class SessionVault: CAPPlugin, CAPBridgedPlugin {
    let identifier="SessionVault", jsName="SessionVault"
    let pluginMethods=methods("save","load","clear")
    private var query: [String:Any] {
        [kSecClass as String:kSecClassGenericPassword,kSecAttrAccount as String:"refresh",
         kSecAttrService as String:(Bundle.main.bundleIdentifier ?? "Ownly")+".session"]
    }
    @objc func save(_ call: CAPPluginCall) {
        guard let value=call.getString("value")?.data(using:.utf8) else {call.reject("Missing value");return}
        let data: [String:Any]=[kSecValueData as String:value,kSecAttrAccessible as String:kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        var status=SecItemUpdate(query as CFDictionary,data as CFDictionary)
        if status==errSecItemNotFound {status=SecItemAdd(query.merging(data){_,b in b} as CFDictionary,nil)}
        guard status==errSecSuccess else {call.reject("钥匙串写入失败");return}
        call.resolve()
    }
    @objc func load(_ call: CAPPluginCall) {
        var q=query, result:CFTypeRef?
        q[kSecReturnData as String]=true
        let status=SecItemCopyMatching(q as CFDictionary,&result)
        if status==errSecItemNotFound {call.resolve([:]);return}
        guard status==errSecSuccess, let data=result as? Data,let value=String(data:data,encoding:.utf8) else {call.reject("请解锁设备后重试");return}
        call.resolve(["value":value])
    }
    @objc func clear(_ call: CAPPluginCall) {
        let status=SecItemDelete(query as CFDictionary)
        guard status==errSecSuccess || status==errSecItemNotFound else {call.reject("钥匙串清理失败");return}
        call.resolve()
    }
}

private final class DirectOnly: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {completionHandler(nil)}
}

@objc(OwnlyService)
class OwnlyService: CAPPlugin, CAPBridgedPlugin {
    let identifier="OwnlyService", jsName="OwnlyService"
    let pluginMethods=methods("send","cancel","openIPA")
    private let paths:Set<String>=["/auth/v1/token?grant_type=password","/auth/v1/token?grant_type=refresh_token","/auth/v1/signup","/auth/v1/resend","/auth/v1/verify","/auth/v1/logout?scope=local","/functions/v1/ownly-sync"]
    private let session:URLSession = {
        let config=URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies=false
        config.urlCache=nil
        config.timeoutIntervalForResource=15
        return URLSession(configuration:config,delegate:DirectOnly(),delegateQueue:nil)
    }()
    @objc func cancel(_ call:CAPPluginCall) {
        guard let id=call.getString("id") else {call.reject("Missing id");return}
        session.getAllTasks { tasks in tasks.filter{$0.taskDescription==id}.forEach{$0.cancel()};call.resolve() }
    }
    @objc func send(_ call:CAPPluginCall) {
        guard let path=call.getString("path"),paths.contains(path),let id=call.getString("id"),
              let key=call.getString("key"),let url=URL(string:"https://xvbxbovzlifrzhuhnvqn.supabase.co"+path) else {call.reject("Invalid service");return}
        var r=URLRequest(url:url,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:15)
        r.httpMethod="POST"
        r.setValue(key,forHTTPHeaderField:"apikey")
        r.setValue("application/json",forHTTPHeaderField:"Content-Type")
        if let bearer=call.getString("token"){r.setValue("Bearer "+bearer,forHTTPHeaderField:"Authorization")}
        r.httpBody=call.getString("payload")?.data(using:.utf8)
        #if targetEnvironment(simulator)
        if ProcessInfo.processInfo.environment["OWNLY_TEST"] != nil {Probe.reply(r,path,call);return}
        #endif
        let task=session.dataTask(with:r){data,response,error in
            guard error==nil,let http=response as? HTTPURLResponse,let data=data,data.count<=4000000,
                  let body=String(data:data,encoding:.utf8) else {call.reject("网络连接失败");return}
            call.resolve(["status":http.statusCode,"body":body])
        }
        task.taskDescription=id
        task.resume()
    }
    @objc func openIPA(_ call:CAPPluginCall) {
        guard let s=call.getString("version"),s.range(of:#"^[0-9]+\.[0-9]+\.[0-9]+$"#,options:.regularExpression) != nil,
          let url=URL(string:"https://github.com/yyyao8/Ownly-APK/releases/download/ios-v\(s)/Ownly-v\(s)-\(hasWidget ? "widget":"core").ipa") else {call.reject("Invalid version");return}
        DispatchQueue.main.async {UIApplication.shared.open(url,options:[:]){ok in if ok {call.resolve()} else {call.reject("无法打开下载页面")}}}
    }
}

#if OWNLY_WIDGET
var hasWidget:Bool {Bundle.main.builtInPlugInsURL.map{FileManager.default.fileExists(atPath:$0.appendingPathComponent("Balance.appex").path)} ?? false}
let groupName="group.com.young.ownly"
var sharedDefaults:UserDefaults? {
    guard hasWidget,FileManager.default.containerURL(forSecurityApplicationGroupIdentifier:groupName) != nil else{return nil}
    return UserDefaults(suiteName:groupName)
}
#else
let hasWidget = false
private var sharedDefaults: UserDefaults? { nil }
#endif
@objc(OwnlyWidget)
class OwnlyWidget: CAPPlugin,CAPBridgedPlugin {
    let identifier="OwnlyWidget",jsName="OwnlyWidget"
    let pluginMethods=methods("network","publish","pending","preview","info")
    private let monitor=NWPathMonitor()
    override func load(){monitor.start(queue:DispatchQueue(label:"ownly.path"))}
    deinit {monitor.cancel()}
    @objc func network(_ call:CAPPluginCall){
        let p=monitor.currentPath
        call.resolve(["wifi":p.status == .satisfied && p.usesInterfaceType(.wifi)])
    }
    @objc func pending(_ call:CAPPluginCall){call.resolve(["rows":[]])}
    @objc func preview(_ call:CAPPluginCall){call.resolve(["images":[]])}
    @objc func info(_ call:CAPPluginCall){call.resolve(["widget":hasWidget,"shared":sharedDefaults != nil,"version":Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.1.2"])}
    @objc func publish(_ call:CAPPluginCall){
        #if OWNLY_WIDGET
        if let d=sharedDefaults {
            if call.getString("scope") != "locked",let n=call.getObject("summary")?["balance"] as? NSNumber {
                d.set(n.doubleValue,forKey:"balance")
            } else {d.removeObject(forKey:"balance")}
            WidgetCenter.shared.reloadTimelines(ofKind:"OwnlyBalance")
        }
        #endif
        if let dates=call.getArray("dates",String.self){Plan.save(dates)}
        call.resolve()
    }
}

@objc(OwnlyDocuments)
class OwnlyDocuments:CAPPlugin,CAPBridgedPlugin {
    let identifier="OwnlyDocuments",jsName="OwnlyDocuments"
    let pluginMethods=methods("feedback","save")
    @objc func feedback(_ call:CAPPluginCall) {
        DispatchQueue.main.async {UIApplication.shared.open(URL(string:"mailto:yoyostudiolab@gmail.com")!,options:[:]){ok in if ok {call.resolve()}else{call.reject("请先配置邮件客户端")}}}
    }
    @objc func save(_ call:CAPPluginCall) {
        guard let raw=call.getString("data"),let bytes=Data(base64Encoded:raw),let ext=call.getString("format"),["csv","xlsx"].contains(ext) else {call.reject("导出失败");return}
        DispatchQueue.main.async {
            guard let vc=self.bridge?.viewController else{call.reject("无法打开分享");return}
            let file=FileManager.default.temporaryDirectory.appendingPathComponent("Ownly-\(UUID().uuidString)."+ext)
            do {try bytes.write(to:file,options:[.atomic,.completeFileProtection])}catch{call.reject("导出失败");return}
            let sheet=UIActivityViewController(activityItems:[file],applicationActivities:nil)
            sheet.popoverPresentationController?.sourceView=vc.view
            sheet.popoverPresentationController?.sourceRect=CGRect(x:vc.view.bounds.midX,y:vc.view.bounds.midY,width:1,height:1)
            sheet.completionWithItemsHandler={_,_,_,_ in try? FileManager.default.removeItem(at:file);call.resolve()}
            vc.present(sheet,animated:true)
        }
    }
}
// Only the target dates are cached. No account IDs, tokens, amounts or ledger writes.
enum Plan {
    static let taskID="com.young.ownly.plan"
    static let defaults=UserDefaults.standard
    static func save(_ dates:[String]){
        defaults.set(dates,forKey:"ownly.plan")
        refresh()
    }
    static func refresh(){
        let f=DateFormatter()
        f.locale=Locale(identifier:"en_US_POSIX")
        f.timeZone=TimeZone(identifier:"Asia/Shanghai")
        f.dateFormat="yyyy-MM-dd"
        let today=f.string(from:Date())
        let dates=defaults.stringArray(forKey:"ownly.plan") ?? []
        defaults.set(dates.filter{$0<=today}.count,forKey:"ownly.due")
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier:taskID)
        if let next=dates.filter({$0>today}).min(),let day=f.date(from:next){
            let request=BGAppRefreshTaskRequest(identifier:taskID)
            request.earliestBeginDate=day
            try? BGTaskScheduler.shared.submit(request)
        }
    }
}
@UIApplicationMain
class AppDelegate:UIResponder,UIApplicationDelegate {
    var window:UIWindow?
    func application(_ app:UIApplication,didFinishLaunchingWithOptions options:[UIApplication.LaunchOptionsKey:Any]?)->Bool{
        BGTaskScheduler.shared.register(forTaskWithIdentifier:Plan.taskID,using:.main){task in
            Plan.refresh()
            task.setTaskCompleted(success:true)
        }
        return true
    }
    func application(_ app:UIApplication,open url:URL,options:[UIApplication.OpenURLOptionsKey:Any]=[:])->Bool{
        guard url.absoluteString=="ownly://record" else{return false}
        return ApplicationDelegateProxy.shared.application(app,open:url,options:options)
    }
}
#if targetEnvironment(simulator)
private final class Reporter:NSObject,WKScriptMessageHandler {
    func userContentController(_ controller:WKUserContentController,didReceive message:WKScriptMessage) {
        guard let value=message.body as? String else{return}
        if value=="local ready" {
            let app=UIApplication.shared
            _=(app.delegate as? AppDelegate)?.application(app,open:URL(string:"ownly://record")!,options:[:])
            return
        }
        var report=value
        if value.contains(" passed") && hasWidget {
            if let amount=sharedDefaults?.double(forKey:"balance"){
                report+=" widget="+String(amount)
            }else{report+=" group unavailable"}
        }
        let path=FileManager.default.urls(for:.documentDirectory,in:.userDomainMask)[0].appendingPathComponent("probe.txt")
        try? report.write(to:path,atomically:true,encoding:.utf8)
    }
}
import CryptoKit
enum Probe {
    static func reply(_ r:URLRequest,_ path:String,_ call:CAPPluginCall){
        let site=ProcessInfo.processInfo.environment["OWNLY_TEST"] ?? "A"
        let user=site=="A" ? "11111111-1111-4111-8111-111111111111":"22222222-2222-4222-8222-222222222222"
        let ledger=site=="A" ? "33333333-3333-4333-8333-333333333333":"44444444-4444-4444-8444-444444444444"
        let body=(try? JSONSerialization.jsonObject(with:r.httpBody ?? Data())) as? [String:Any]
        var result:[String:Any]=["owner":user,"ledger":ledger,"site":site]
        if path.hasPrefix("/auth/v1/token") {
            result=["access_token":"mock-"+site,"refresh_token":"mock-refresh-"+site,"user":["id":user,"email":site+"@example.invalid","email_confirmed_at":"2026-01-01"]]
        } else if path=="/functions/v1/ownly-sync",r.value(forHTTPHeaderField:"Authorization")=="Bearer mock-"+site {
            if body?["action"] as? String=="read",body?["ledger"] as? String==ledger {
                let balance=site=="A" ? 123 : 456
                let payload=#"{"accounts":[{"id":"demo","name":"Synthetic","openingBalance":\#(balance),"openingDate":"2026-01-01"}],"asset_records":[],"installment_details":[],"deposits":[],"goals":[],"allocations":[],"salaries":[],"subscriptions":[],"records":[]}"#
                result["head"]=1
                result["revision"]=1
                result["payload"]=payload
                result["digest"]=SHA256.hash(data:Data(payload.utf8)).map{String(format:"%02x",$0)}.joined()
                result["saved"]="2026-01-01T15:20:00Z"
            }
            else if body?["action"] as? String != "route" {call.reject("wrong ledger");return}
        } else {call.reject("unhandled");return}
        let data=try! JSONSerialization.data(withJSONObject:result)
        call.resolve(["status":200,"body":String(decoding:data,as:UTF8.self)])
    }
}
#endif
