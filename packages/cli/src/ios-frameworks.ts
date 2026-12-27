// The frameworks in the iOS SDK 27.3, in lower case, without those that start
// with "_", because the name of a module cannot. clang searches both directories.
// To refresh the list for a new Xcode, run this command, and put its output in
// the string:
//
//   cd "$(xcrun --sdk iphoneos --show-sdk-path)/System/Library" && ls Frameworks SubFrameworks |
//     sed -n 's/^\([^_].*\)\.framework$/\1/p' | tr '[:upper:]' '[:lower:]' | sort | fmt -w 90
export const iosFrameworks = new Set(
  `
accelerate accessibility accessoryliveactivities accessorynotifications accessorysetupkit
accessorytransportextension accounts activitykit adattributionkit addressbook
addressbookui adservices adsupport alarmkit appclip appintents appintentstypesupport
appmanagedfeatures appmigrationkit apptrackingtransparency arkit arkitcore arkitfoundation
arkitui assetslibrary assignables audioaccessorykit audiotoolbox audiounit
authenticationservices automateddeviceenrollment automaticassessmentconfiguration avfaudio
avfoundation avkit avrouting avsystemrouting backgroundassets backgroundtasks
browserenginecore browserenginekit browserkit businesschat callkit carkey carplay
cfnetwork charts cinematic classkit classkitui clockkit cloudkit colorsync combine
computegraph contactprovider contacts contactsui coreai coreaiasset coreaicache
coreaicommon coreaicompiler coreaidelegates coreairuntime coreaudio coreaudiokit
coreaudiotypes corebluetooth coredata corefoundation coregraphics corehaptics coreimage
corelocation corelocationui coremedia coremediaio coremidi coreml coremotion corenfc
coreservices corespotlight coretelephony coretext coretransferable corevideo
crashreportextension createml createmlcomponents cryptokit cryptotokenkit datadetection
declaredagerange developertoolssupport deviceactivity devicecheck devicediscoveryextension
devicediscoveryui dockkit energykit eventkit eventkitui exposurenotification
extensionfoundation extensionkit externalaccessory familycontrols fileprovider
fileproviderui financekit financekitui focusengine foundation foundationmodels
foundationmodelscore gamecontroller gamekit gameplaykit gamesave geotoolbox glkit
groupactivities gss healthkit healthkitui homeextensions homekit iad
identitydocumentservices identitydocumentservicesui identitylookup identitylookupui
imagecapturecore imageio imageplayground immersivemediasupport intents intentsui iokit
iosurface javascriptcore journalingsuggestions lightweightcoderequirements
linkpresentation linksecurity livecommunicationkit localauthentication
localauthenticationembeddedui lockedcameracapture managedapp managedappdistribution
managedsettings managedsettingsui mapkit marketplacekit matter mattersupport
mediaaccessibility mediadevice mediaintelligence mediaintents mediaplayer mediasetup
mediatoolbox messages messageui metal metalfx metalkit metalperformanceprimitives
metalperformanceshaders metalperformanceshadersgraph metrickit mlcompute
mobilecoreservices modelio multipeerconnectivity musickit musicunderstanding
naturallanguage nearbyinteraction network networkextension notificationcenter nowplaying
openal opengles oslog paperkit passkit pdfkit pencilkit permissionkit phase photos
photosui proximityreader pushkit pushtotalk quartzcore quicklook quicklookthumbnailing
realitycoredeformation realitycorerenderer realitycoretextureprocessing realityfoundation
realityfoundationcloth realitykit relevancekit replaykit roomplan safariservices safetykit
scenekit screencapturekit screentime secureelementcredential security securityui
sensitivecontentanalysis sensorkit servicesaccountlinking shadergraph sharedwithyou
sharedwithyoucore shazamkit social soundanalysis speech spritekit statereporting
stickerfoundation stickerkit storekit suggestedactions swiftdata swiftui swiftuicore
symbols systemconfiguration systemextensions tabulardata telephonymessagingkit
threadnetwork tipkit touchcontroller translation translationuiprovider trustinsights
twitter uikit uiutilities uniformtypeidentifiers usdkit usernotifications
usernotificationsui videosubscriberaccount videotoolbox vision visionkit
visualintelligence watchconnectivity weatherkit webkit widgetkit wifiaware
wifiinfrastructure wirelessinsights workoutkit
`
    .trim()
    .split(/\s+/),
);
