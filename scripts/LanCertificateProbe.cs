// Browser enrollment must work before Windows trusts
// this deployment. Only this individual connection uses the supplied CA.
using System;
using System.IO;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;

public static class LanCertificateProbe {
    public sealed class Result {
        public string Code = "TCP_ERROR";
        public bool Trusted;
        public string Source;
    }
    // Windows chain validation can report only the untrusted issuer before
    // enrollment. Require the exact IP or DNS SAN in the server certificate.
    private static int ReadLength(byte[] data, ref int offset) {
        if (offset >= data.Length) return -1;
        int length = data[offset++];
        if (length < 128) return length;
        int count = length & 127;
        if (count == 0 || count > 3 || count > data.Length-offset) return -1;
        length = 0;
        while (count-- > 0) length = length * 256 + data[offset++];
        return length;
    }
    private static bool HasAddress(X509Certificate2 leaf, string address) {
        var names = leaf.Extensions["2.5.29.17"];
        IPAddress ip;
        if (names == null) return false;
        bool numeric = IPAddress.TryParse(address,out ip);
        byte[] data = names.RawData, expected = numeric ? ip.GetAddressBytes() : Encoding.ASCII.GetBytes(address.ToLowerInvariant());
        int offset = 1;
        if (data.Length < 2 || data[0] != 0x30 || ReadLength(data,ref offset) != data.Length-offset) return false;
        bool found = false;
        while (offset < data.Length) {
            byte kind = data[offset++];
            int size = ReadLength(data,ref offset);
            if (size < 0 || size > data.Length-offset) return false;
            if (kind == (numeric ? 0x87 : 0x82) && size == expected.Length) {
                bool same = true;
                for (int i=0;i<size;i++) if (data[offset+i]!=expected[i]) same=false;
                if (same) found=true;
            }
            offset += size;
        }
        return found;
    }
    public static bool Verify(string address, int port, string domain, X509Certificate2 ca) {
        var result = Inspect(address,port,domain,ca);
        if (result.Code != "IP_OK") throw new IOException(result.Code);
        return result.Trusted;
    }
    public static Result Inspect(string address, int port, string domain, X509Certificate2 ca) {
        var result = new Result();
        try {
            result.Trusted = Check(address,port,domain,ca,result);
            result.Code = "IP_OK";
        } catch (SocketException error) {
            if (result.Code == "TCP_ERROR") {
                switch(error.SocketErrorCode) {
                    case SocketError.TimedOut: result.Code = "TCP_TIMEOUT"; break;
                    case SocketError.ConnectionRefused: result.Code = "TCP_REFUSED"; break;
                    case SocketError.HostUnreachable:
                    case SocketError.NetworkUnreachable: result.Code = "TCP_UNREACHABLE"; break;
                }
            }
        } catch (TimeoutException) { result.Code = "TCP_TIMEOUT"; }
        catch (Exception) { /* Keep the last stage, never expose OS paths or credentials. */ }
        return result;
    }
    private static bool Check(string address, int port, string domain, X509Certificate2 ca, Result result) {
        bool trusted = false;
        using (var client = new TcpClient(AddressFamily.InterNetwork)) {
            var pending = client.BeginConnect(IPAddress.Parse(address), port, null, null);
            using(var wait = pending.AsyncWaitHandle) {
                if (!wait.WaitOne(4500)) throw new TimeoutException("TCP connection timeout");
            }
            client.EndConnect(pending);
            result.Source = ((IPEndPoint)client.Client.LocalEndPoint).Address.ToString();
            result.Code = "TLS_HANDSHAKE";
            client.ReceiveTimeout = 6000;
            client.SendTimeout = 6000;
            using (var stream = new SslStream(client.GetStream(), false, (sender, remote, chain, errors) => {
                if (remote == null) return false;
                using (var leaf = new X509Certificate2(remote))
                using (var verified = new X509Chain()) {
                    if (!HasAddress(leaf,domain) || (errors & SslPolicyErrors.RemoteCertificateNameMismatch) != 0) {
                        result.Code = "TLS_NAME"; return false;
                    }
                    if ((errors & ~SslPolicyErrors.RemoteCertificateChainErrors) != 0) return false;
                    var now = DateTime.UtcNow;
                    if (now < leaf.NotBefore.ToUniversalTime() || now > leaf.NotAfter.ToUniversalTime() ||
                        now < ca.NotBefore.ToUniversalTime() || now > ca.NotAfter.ToUniversalTime()) {
                        result.Code = "TLS_DATE"; return false;
                    }
                    result.Code = "TLS_CA";
                    verified.ChainPolicy.ExtraStore.Add(ca);
                    verified.ChainPolicy.RevocationMode = X509RevocationMode.NoCheck;
                    verified.ChainPolicy.ApplicationPolicy.Add(new Oid("1.3.6.1.5.5.7.3.1"));
                    // Only accept an unknown root if it is the exact bundled CA.
                    verified.ChainPolicy.VerificationFlags = X509VerificationFlags.AllowUnknownCertificateAuthority;
                    if (!verified.Build(leaf) || verified.ChainElements.Count != 2 ||
                        !String.Equals(verified.ChainElements[1].Certificate.GetRawCertDataString(),
                                       ca.GetRawCertDataString(), StringComparison.Ordinal)) return false;
                    trusted = errors == SslPolicyErrors.None;
                    result.Code = "TLS_HANDSHAKE";
                    return true;
                }
            })) {
                stream.AuthenticateAsClient(domain);
                result.Code = "HTTP_NOT_LUOJIAN";
                byte[] request = Encoding.ASCII.GetBytes("GET /api/v1/health HTTP/1.1\r\nHost: " + domain + ":" + port +
                    "\r\nConnection: close\r\nAccept: application/json\r\n\r\n");
                stream.Write(request, 0, request.Length);
                using (var reader = new StreamReader(stream, Encoding.UTF8)) {
                    char[] response = new char[8192];
                    string text = new string(response,0,reader.ReadBlock(response,0,response.Length));
                    if (!text.StartsWith("HTTP/1.1 200 ",StringComparison.Ordinal) ||
                        !text.Contains("\"ok\":true") || !text.Contains("\"version\":"))
                        throw new IOException("Invalid Luojian health response");
                }
            }
        }
        return trusted;
    }
}
