// A self-signed certificate for a made-up host, used only by tests that run a throwaway HTTPS server on 127.0.0.1. Nothing trusts it and it protects nothing;
// it is stored here because the container image has no openssl to make one.
export const testKey=`-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgvaT+j7oTFX8M5v5R
598Aus/F//sUEs68fFkYE9xWdLehRANCAATZ8dhabpKDVPlZE1ifUo8ULSutv82W
7vIMn7/HFf251BZs5fChhkCgyQY3ixCpXnt34lGZal18GeyzrfQvcxkc
-----END PRIVATE KEY-----
`;
export const testCert=`-----BEGIN CERTIFICATE-----
MIIBqzCCAVCgAwIBAgIUWnNoOUJhHFFoXNO9d4g3pAUPdsAwCgYIKoZIzj0EAwIw
GzEZMBcGA1UEAwwQc2xvdy5leGFtcGxlLmNvbTAgFw0yNjEyMjIxOTAzMTdaGA8y
MTI2MTEyODE5MDMxN1owGzEZMBcGA1UEAwwQc2xvdy5leGFtcGxlLmNvbTBZMBMG
ByqGSM49AgEGCCqGSM49AwEHA0IABNnx2FpukoNU+VkTWJ9SjxQtK62/zZbu8gyf
v8cV/bnUFmzl8KGGQKDJBjeLEKlee3fiUZlqXXwZ7LOt9C9zGRyjcDBuMB0GA1Ud
DgQWBBSEb+SRTKWKqhWwG9qHF29anGYkiTAfBgNVHSMEGDAWgBSEb+SRTKWKqhWw
G9qHF29anGYkiTAPBgNVHRMBAf8EBTADAQH/MBsGA1UdEQQUMBKCEHNsb3cuZXhh
bXBsZS5jb20wCgYIKoZIzj0EAwIDSQAwRgIhAP/Q3ANaXnhoxXOvSWQ0tMgLmvNx
ehtHM3dkNClUmOjjAiEA75vqzpzurUlyDNBH41XT7mE7jpTB4w1uTiKq8mYHq3I=
-----END CERTIFICATE-----
`;
