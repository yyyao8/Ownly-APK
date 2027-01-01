import XCTest

final class Gallery: XCTestCase {
    func testGallery() throws {
        let spring = XCUIApplication(bundleIdentifier:"com.apple.springboard")
        XCUIDevice.shared.press(.home)
        sleep(2)
        func shot(_ title:String){
            let item = XCTAttachment(screenshot:XCUIScreen.main.screenshot())
            item.lifetime = .keepAlways
            item.name=title
            add(item)
            print("Gallery step",title)
            print(spring.debugDescription.prefix(6500))
        }
        func button(_ names:[String])->XCUIElement? {
            let all=spring.descendants(matching:.any)
            for name in names {
                let item=all.matching(NSPredicate(format:"label == %@",name)).firstMatch
                if item.exists && item.isHittable {return item}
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
        let search=spring.searchFields.firstMatch
        XCTAssertTrue(search.waitForExistence(timeout:5))
        guard search.exists else{return}
        search.tap()
        search.typeText("Ownly")
        sleep(2)
        shot("Ownly search")
        guard let ownly=button(["Ownly","Ownly 余额"]) else {XCTFail("Missing Ownly");return}
        ownly.tap()
        sleep(2)
        shot("Ownly widget")
        guard let insert=button(["Add Widget","添加小组件"]) else {XCTFail("Missing add");return}
        insert.tap()
        sleep(2)
        button(["Done","完成"])?.tap()
        sleep(2)
        shot("Ownly home")
        print("Ownly gallery and widget insertion passed")
    }
}
