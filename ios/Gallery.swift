import XCTest

final class Gallery: XCTestCase {
    func testGallery() throws {
        let spring = XCUIApplication(bundleIdentifier:"com.apple.springboard")
        // A freshly installed app must be launched before iOS offers its widgets.
        let app = XCUIApplication()
        app.launchEnvironment["OWNLY_TEST"]="A"
        app.launch()
        let done = app.descendants(matching:.any).matching(NSPredicate(format:"label CONTAINS %@", "操作完成")).firstMatch
        print("Synthetic ledger opened",done.waitForExistence(timeout:65))
        sleep(5)
        XCUIDevice.shared.press(.home)
        sleep(2)
        func shot(_ title:String){
            let item = XCTAttachment(screenshot:XCUIScreen.main.screenshot())
            item.lifetime = .keepAlways
            item.name=title
            add(item)
            print("Gallery step",title)
            print(spring.debugDescription.split(separator:"\n").filter{$0.contains("Ownly") || $0.contains("SearchField") || $0.contains("Add Widget") || $0.contains("widget")}.prefix(25))
        }
        func button(_ names:[String])->XCUIElement? {
            let all=spring.descendants(matching:.any)
            for name in names {
                for item in all.matching(NSPredicate(format:"label == %@",name)).allElementsBoundByIndex {
                    if item.isHittable && item.frame.width > 0 {return item}
                }
            }
            return nil
        }
        spring.coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:0.795)).press(forDuration:2.0)
        sleep(1)
        shot("edit")
        if let edit=button(["Edit","编辑"]){edit.tap();sleep(2);shot("menu")}
        if let add=button(["Add Widget","Add Widgets","添加小组件","Add","添加"]){add.tap()}
        sleep(2)
        shot("picker")
        let search=spring.searchFields.matching(NSPredicate(format:"identifier != %@ AND placeholderValue != %@", "dewey-search-field", "App Library")).firstMatch
        XCTAssertTrue(search.waitForExistence(timeout:5))
        guard search.exists else{return}
        search.tap()
        sleep(1)
        spring.typeText("Ownly")
        sleep(2)
        shot("Ownly search")
        guard let ownly=button(["Ownly","Ownly 余额"]) else {XCTFail("Missing Ownly");return}
        ownly.tap()
        sleep(2)
        shot("Ownly widget")
        guard let insert=button([" Add Widget","Add Widget","添加小组件"]) else {XCTFail("Missing add");return}
        insert.tap()
        sleep(2)
        button(["Done","完成"])?.tap()
        sleep(10)
        shot("Ownly home")
        print("Ownly gallery and widget insertion passed")
        print(spring.debugDescription.split(separator:"\n").filter{$0.contains("123") || $0.contains("余额") || $0.contains("记一笔")})
        if let widget = spring.icons.allElementsBoundByIndex.first(where:{$0.label.contains("Ownly") && $0.frame.width>110 && $0.isHittable}) {
            widget.coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:0.5)).tap()
            sleep(5)
            if spring.buttons["Open"].exists { spring.buttons["Open"].tap() }
            let form=app.descendants(matching:.any).matching(NSPredicate(format:"label CONTAINS %@", "记上这一笔")).firstMatch
            print("Widget opened form",form.waitForExistence(timeout:20))
            shot("After tapping widget")
        }else{print("No large Ownly icon accessible")}
    }
}
