import SwiftUI
import WidgetKit

struct BalanceEntry:TimelineEntry {
    let date:Date
    let amount:Double?
}
struct Provider:TimelineProvider {
    func placeholder(in context:Context)->BalanceEntry {BalanceEntry(date:Date(),amount:nil)}
    private func current()->BalanceEntry {
        let group="group.com.young.ownly"
        guard FileManager.default.containerURL(forSecurityApplicationGroupIdentifier:group) != nil,
              let shared=UserDefaults(suiteName:group) else{return BalanceEntry(date:Date(),amount:nil)}
        return BalanceEntry(date:Date(),amount:(shared.object(forKey:"balance") as? NSNumber)?.doubleValue)
    }
    func getSnapshot(in context:Context,completion:@escaping (BalanceEntry)->Void){completion(context.isPreview ? placeholder(in:context):current())}
    func getTimeline(in context:Context,completion:@escaping (Timeline<BalanceEntry>)->Void){
        completion(Timeline(entries:[current()],policy:.after(Date().addingTimeInterval(1800))))
    }
}
struct Card:View {
    let entry:BalanceEntry
    private let ink=Color(red:0.114,green:0.361,blue:0.302)
    var content:some View {
        VStack(alignment:.leading,spacing:8){
            HStack {
                Text("Ownly").font(.system(.headline,design:.serif))
                Spacer()
                Image(systemName:"plus").font(.headline).padding(7).background(Color.mint.opacity(0.18),in:Circle())
            }
            Spacer(minLength:0)
            Text("当前余额").font(.caption)
            if let n=entry.amount {
                Text(n,format:.currency(code:"CNY")).font(.system(size:25,weight:.semibold,design:.rounded)).minimumScaleFactor(0.44).lineLimit(1).privacySensitive()
            } else {Text("打开账本").font(.headline)}
            Text("轻点记一笔").font(.caption2)
        }.foregroundColor(ink).widgetURL(URL(string:"ownly://record"))
    }
    var body:some View {
        if #available(iOSApplicationExtension 17.0,*) {content.containerBackground(.white,for:.widget)}
        else {content.padding().background(Color.white)}
    }
}
@main
struct Balance:Widget {
    var body:some WidgetConfiguration {
        StaticConfiguration(kind:"OwnlyBalance",provider:Provider()){entry in Card(entry:entry)}
            .configurationDisplayName("Ownly 余额").description("查看当前账本余额，轻点打开记账。").supportedFamilies([.systemSmall])
    }
}
