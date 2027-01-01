require 'xcodeproj'
Dir.chdir('ios/App')
project=Xcodeproj::Project.open('App.xcodeproj')
app=project.targets.find{|t|t.name=='App'}
# Only the UI-test project embeds the existing simulator fixture.
app.resources_build_phase.add_file_reference(project.main_group.new_file('../Probe.js'))
tests=project.new_target(:ui_test_bundle, 'Gallery', :ios, '16.4')
tests.add_dependency(app)
tests.source_build_phase.add_file_reference(project.main_group.new_file('../Gallery.swift'))
tests.build_configurations.each do |c|
  c.build_settings.merge!({'PRODUCT_NAME'=>'Gallery','GENERATE_INFOPLIST_FILE'=>'YES','TEST_TARGET_NAME'=>'App','SWIFT_VERSION'=>'5.0','PRODUCT_BUNDLE_IDENTIFIER'=>'com.young.ownly.gallery'})
end
project.save
s=Xcodeproj::XCScheme.new
s.add_build_target(app)
s.add_build_target(tests)
s.add_test_target(tests)
s.set_launch_target(app)
s.save_as(project.path,'Gallery',true)
