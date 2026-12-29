export const TASK_TYPE_ORACLE = 'oracle';
export const MODULE_ORACLE = 'oracle';
export const WORKFLOW_REGISTRATION = 'registration';
export const WORKFLOW_LAUNCH_INSTANCE = 'launch_instance';
export const TASK_TYPE_ORACLE_REGISTRATION_DIAGNOSTIC = 'oracle_registration_diagnostic';
export const MODULE_ORACLE_REGISTRATION_DIAGNOSTIC = 'oracle_registration_diagnostic';
export const WORKFLOW_REGISTRATION_DIAGNOSTIC = 'registration_diagnostic';

export const QUICK_FILL_OCI_CONFIG = 'oci_config';

export const MODULE_SETTING_BILLING_COUNTRY = 'billingCountry';
export const MODULE_SETTING_FIRST_NAME = 'firstName';
export const MODULE_SETTING_LAST_NAME = 'lastName';
export const MODULE_SETTING_DEPARTMENT_NAME = 'departmentName';
export const MODULE_SETTING_JOB_TITLE = 'jobTitle';
export const MODULE_SETTING_PASSWORD = 'password';
export const MODULE_SETTING_HOME_REGION = 'homeRegion';
export const MODULE_SETTING_ADDRESS1 = 'address1';
export const MODULE_SETTING_CITY = 'city';
export const MODULE_SETTING_PROVINCE = 'province';
export const MODULE_SETTING_POSTAL_CODE = 'postalCode';
export const MODULE_SETTING_PHONE_NUMBER = 'phoneNumber';
export const MODULE_SETTING_CARD_TYPE = 'cardType';
export const MODULE_SETTING_CARD_NUMBER = 'cardNumber';
export const MODULE_SETTING_EXPIRY_MONTH = 'expiryMonth';
export const MODULE_SETTING_EXPIRY_YEAR = 'expiryYear';
export const MODULE_SETTING_CARD_CVN = 'cardCVN';

export const MODULE_SETTING_OCI_USER = 'ociUser';
export const MODULE_SETTING_OCI_FINGERPRINT = 'ociFingerprint';
export const MODULE_SETTING_OCI_TENANCY = 'ociTenancy';
export const MODULE_SETTING_OCI_REGION = 'ociRegion';
export const MODULE_SETTING_OCI_PRIVATE_KEY = 'ociPrivateKey';
export const MODULE_SETTING_OCI_COMPARTMENT_ID = 'ociCompartmentId';
export const MODULE_SETTING_LAUNCH_SHAPE_TYPE = 'launchShapeType';
export const MODULE_SETTING_LAUNCH_OCPUS = 'launchOcpus';
export const MODULE_SETTING_LAUNCH_MEMORY_GB = 'launchMemoryInGBs';
export const MODULE_SETTING_LAUNCH_BOOT_VOLUME_GB = 'launchBootVolumeGBs';
export const MODULE_SETTING_LAUNCH_OS_PRESET = 'launchOsPreset';
export const MODULE_SETTING_LAUNCH_DISPLAY_NAME = 'launchDisplayName';
export const MODULE_SETTING_LAUNCH_AD = 'launchAvailabilityDomain';
export const MODULE_SETTING_LAUNCH_SUBNET_ID = 'launchSubnetId';
export const MODULE_SETTING_LAUNCH_IMAGE_ID = 'launchImageId';
export const MODULE_SETTING_LAUNCH_SSH_PUBLIC_KEY = 'launchSshPublicKey';
export const MODULE_SETTING_LAUNCH_SSH_PRIVATE_KEY = 'launchSshPrivateKey';
export const MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED = 'launchMultiAdDelayEnabled';
export const MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS = 'launchMultiAdDelayMinSeconds';
export const MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS = 'launchMultiAdDelayMaxSeconds';

export const LAUNCH_SHAPE_TYPE_ARM = 'arm';
export const LAUNCH_SHAPE_TYPE_AMD = 'amd';
export const OCI_SHAPE_ARM_FREE = 'VM.Standard.A1.Flex';
export const OCI_SHAPE_AMD_FREE = 'VM.Standard.E2.1.Micro';

export const LAUNCH_OS_UBUNTU_24_04_MINIMAL = 'ubuntu_24_04_minimal';
export const LAUNCH_OS_UBUNTU_24_04 = 'ubuntu_24_04';
export const LAUNCH_OS_UBUNTU_22_04_MINIMAL = 'ubuntu_22_04_minimal';
export const LAUNCH_OS_UBUNTU_22_04 = 'ubuntu_22_04';
export const LAUNCH_OS_ORACLE_LINUX_9 = 'oracle_linux_9';
export const LAUNCH_OS_ORACLE_LINUX_8 = 'oracle_linux_8';
export const LAUNCH_OS_DEBIAN_12 = 'debian_12';

export const LAUNCH_DEFAULT_ARM_OCPUS = 2;
export const LAUNCH_DEFAULT_ARM_MEMORY_GB = 12;
export const LAUNCH_DEFAULT_BOOT_VOLUME_GB = 50;
export const LAUNCH_MIN_BOOT_VOLUME_GB = 50;
export const LAUNCH_MAX_BOOT_VOLUME_GB = 200;
export const LAUNCH_MIN_ARM_OCPUS = 1;
export const LAUNCH_MAX_ARM_OCPUS = 4;
export const LAUNCH_MIN_ARM_MEMORY_GB = 6;
export const LAUNCH_MAX_ARM_MEMORY_GB = 24;
export const LAUNCH_DEFAULT_MULTI_AD_DELAY_MIN_SECONDS = 3;
export const LAUNCH_DEFAULT_MULTI_AD_DELAY_MAX_SECONDS = 5;
export const LAUNCH_MIN_MULTI_AD_DELAY_SECONDS = 0;
export const LAUNCH_MAX_MULTI_AD_DELAY_SECONDS = 300;

export const NODE_INITIALIZE = 'initialize';
export const NODE_OPEN_SIGNUP = 'open-signup';
export const NODE_FILL_IDENTITY = 'fill-identity';
export const NODE_SOLVE_CAPTCHA = 'solve-captcha';
export const NODE_SEND_VERIFICATION = 'send-verification';
export const NODE_READ_VERIFICATION = 'read-verification';
export const NODE_OPEN_VERIFICATION = 'open-verification';
export const NODE_FILL_ACCOUNT = 'fill-account';
export const NODE_SELECT_HOME_REGION = 'select-home-region';
export const NODE_FILL_ADDRESS = 'fill-address';
export const NODE_OPEN_PAYMENT = 'open-payment';
export const NODE_FILL_PAYMENT = 'fill-payment';
export const NODE_CLOSE_PAYMENT = 'close-payment';
export const NODE_SUBMIT_REGISTRATION = 'submit-registration';
export const NODE_CHECK_RESULT = 'check-result';
export const NODE_WAIT_FOR_INSPECTION = 'wait-for-inspection';
export const NODE_COMPLETE = 'complete';
export const NODE_DIAGNOSTIC_INITIALIZE = 'diagnostic-initialize';
export const NODE_DIAGNOSTIC_OPEN_SIGNUP = 'diagnostic-open-signup';
export const NODE_DIAGNOSTIC_FILL_IDENTITY = 'diagnostic-fill-identity';
export const NODE_DIAGNOSTIC_SOLVE_CAPTCHA = 'diagnostic-solve-captcha';
export const NODE_DIAGNOSTIC_COMPLETE = 'diagnostic-complete';

export const NODE_LAUNCH_INITIALIZE = 'launch-initialize';
export const NODE_LAUNCH_ACQUIRE_PROXY = 'launch-acquire-proxy';
export const NODE_LAUNCH_DISCOVER_RESOURCES = 'launch-discover-resources';
export const NODE_LAUNCH_CREATE_INSTANCE = 'launch-create-instance';
export const NODE_LAUNCH_COMPLETE = 'launch-complete';

export const HANDLER_INITIALIZE = 'oracle.registration.initialize';
export const HANDLER_OPEN_SIGNUP = 'oracle.registration.open_signup';
export const HANDLER_FILL_IDENTITY = 'oracle.registration.fill_identity';
export const HANDLER_SOLVE_CAPTCHA = 'oracle.registration.solve_captcha';
export const HANDLER_SEND_VERIFICATION = 'oracle.registration.send_verification';
export const HANDLER_READ_VERIFICATION = 'oracle.registration.read_verification';
export const HANDLER_OPEN_VERIFICATION = 'oracle.registration.open_verification';
export const HANDLER_FILL_ACCOUNT = 'oracle.registration.fill_account';
export const HANDLER_SELECT_HOME_REGION = 'oracle.registration.select_home_region';
export const HANDLER_FILL_ADDRESS = 'oracle.registration.fill_address';
export const HANDLER_OPEN_PAYMENT = 'oracle.registration.open_payment';
export const HANDLER_FILL_PAYMENT = 'oracle.registration.fill_payment';
export const HANDLER_CLOSE_PAYMENT = 'oracle.registration.close_payment';
export const HANDLER_SUBMIT_REGISTRATION = 'oracle.registration.submit_registration';
export const HANDLER_CHECK_RESULT = 'oracle.registration.check_result';
export const HANDLER_WAIT_FOR_INSPECTION = 'oracle.registration.wait_for_inspection';
export const HANDLER_COMPLETE = 'oracle.registration.complete';
export const HANDLER_DIAGNOSTIC_INITIALIZE = 'oracle.registration_diagnostic.initialize';
export const HANDLER_DIAGNOSTIC_OPEN_SIGNUP = 'oracle.registration_diagnostic.open_signup';
export const HANDLER_DIAGNOSTIC_FILL_IDENTITY = 'oracle.registration_diagnostic.fill_identity';
export const HANDLER_DIAGNOSTIC_SOLVE_CAPTCHA = 'oracle.registration_diagnostic.solve_captcha';
export const HANDLER_DIAGNOSTIC_COMPLETE = 'oracle.registration_diagnostic.complete';

export const HANDLER_LAUNCH_INITIALIZE = 'oracle.launch.initialize';
export const HANDLER_LAUNCH_ACQUIRE_PROXY = 'oracle.launch.acquire_proxy';
export const HANDLER_LAUNCH_DISCOVER_RESOURCES = 'oracle.launch.discover_resources';
export const HANDLER_LAUNCH_CREATE_INSTANCE = 'oracle.launch.create_instance';
export const HANDLER_LAUNCH_COMPLETE = 'oracle.launch.complete';

export const SIGNAL_POSSIBLE_SUCCESS = 'possible_success';
export const SIGNAL_EMAIL_VERIFICATION_FAILED = 'email_verification_failed';
export const SIGNAL_REGISTRATION_REJECTED = 'registration_rejected';
export const SIGNAL_ALREADY_LAUNCHED = 'already_launched';

export const RESULT_CODE_ALREADY_LAUNCHED = 'already_launched';

export const PERSISTENT_KEY_PENDING_LAUNCH = 'oracle.launch.pendingLaunch';
export const PERSISTENT_KEY_LAUNCHED_INSTANCE = 'oracle.launch.launchedInstance';
export const PERSISTENT_KEY_CACHED_RESOURCES = 'oracle.launch.cachedResources';

export const RUNTIME_STATE_FAILURE = 'oracle.failure';
export const RUNTIME_STATE_VERIFICATION_REQUESTED_AT = 'oracle.verification_requested_at';
export const RUNTIME_STATE_VERIFICATION_URL = 'oracle.verification_url';
export const RUNTIME_STATE_PAYMENT_SUBMITTED = 'oracle.payment_submitted';
export const RUNTIME_STATE_PAYMENT_VERIFIED = 'oracle.payment_verified';
export const RUNTIME_STATE_TRIAL_SUBMITTED = 'oracle.trial_submitted';
export const RUNTIME_STATE_ACCOUNT = 'oracle.runtime.account';
export const RUNTIME_STATE_PROXY = 'oracle.runtime.proxy';
export const RUNTIME_STATE_BROWSER_NODE = 'oracle.runtime.browserNode';

export const RUNTIME_STATE_LAUNCH_ALREADY_DONE = 'oracle.launch.runtime.already_done';
export const RUNTIME_STATE_LAUNCH_RESOURCES = 'oracle.launch.runtime.resources';
export const RUNTIME_STATE_LAUNCH_SUCCEEDED = 'oracle.launch.runtime.succeeded';

export const DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS = 120;
export const ACCOUNT_SOURCE_MANUAL = 'manual';
export const ACCOUNT_SELECTION_AUTO = 'auto';
