require 'xcodeproj'
Dir.chdir('ios/App')
p = Xcodeproj::Project.open('App.xcodeproj')
app = p.targets.find{|t| t.name=='App'}
abort 'already configured' if p.targets.any?{|t| t.name=='Balance'}
target = p.new_target(:app_extension, 'Balance', :ios, '16.4')
target.source_build_phase.add_file_reference(p.main_group.new_file('../Balance.swift'))
target.build_configurations.each do |cfg|
  cfg.build_settings.merge!({'PRODUCT_NAME'=>'Balance','PRODUCT_MODULE_NAME'=>'Balance','SWIFT_VERSION'=>'5.0','PRODUCT_BUNDLE_IDENTIFIER'=>'com.young.ownly.balance',
    'INFOPLIST_FILE'=>'../Balance.plist','APPLICATION_EXTENSION_API_ONLY'=>'YES','SKIP_INSTALL'=>'YES',
    'TARGETED_DEVICE_FAMILY'=>'1,2','MARKETING_VERSION'=>'1.1.2','CURRENT_PROJECT_VERSION'=>'2',
    'LD_RUNPATH_SEARCH_PATHS'=>'$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks'})
end
[app,target].each do |t|
  t.build_configurations.each{|cfg|cfg.build_settings['CODE_SIGN_ENTITLEMENTS']='../Shared.entitlements'}
end
app.build_configurations.each do |cfg|
  cfg.build_settings['SWIFT_ACTIVE_COMPILATION_CONDITIONS'] = '$(inherited) OWNLY_WIDGET'
end
app.add_dependency(target)
embed = app.new_copy_files_build_phase('Embed App Extensions')
embed.symbol_dst_subfolder_spec = :plug_ins
embed.add_file_reference(target.product_reference).settings={'ATTRIBUTES'=>['RemoveHeadersOnCopy']}
p.save
