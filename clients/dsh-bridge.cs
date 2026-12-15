// dsh-bridge — print the current DSH Web URL (with token), or its session cookie.
//
// Usage:
//   dsh-bridge.exe [url|cookie]
//
// Environment:
//   DSH_HOME  DSH home directory (default: %USERPROFILE%\.dsh)
//   DSH_PORT  port the DSH web server listens on (default: 3080)
//
// The plugin (`dsh-get-token-url`) answers this route with a freshly minted
// URL. The cookie is NOT handed out by the plugin — it is minted by DSH when
// that URL is visited, so `cookie` visits it and reads the Set-Cookie header
// off the 303 response WITHOUT following the redirect: the redirect target
// needs the cookie that was just issued, so following it would answer 401.
//
// Build (C# 5 / .NET Framework 4.0, no dependencies):
//   csc /nologo /optimize+ /out:dsh-bridge.exe dsh-bridge.cs
using System;
using System.IO;
using System.Net;
using System.Text;

internal static class Bridge
{
    private const int TimeoutMs = 3000;

    private static int Main(string[] args)
    {
        try
        {
            string mode = args.Length > 0 ? args[0] : "url";
            if (mode != "url" && mode != "cookie")
            {
                Console.Error.WriteLine("usage: dsh-bridge.exe [url|cookie]");
                return 2;
            }

            string home = Environment.GetEnvironmentVariable("DSH_HOME");
            if (string.IsNullOrEmpty(home))
            {
                home = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".dsh");
            }
            string port = Environment.GetEnvironmentVariable("DSH_PORT");
            if (string.IsNullOrEmpty(port)) port = "3080";

            string url = BridgeUrl(home, port);
            if (mode == "url")
            {
                Console.WriteLine(url);
                return 0;
            }

            string cookie = SessionCookie(url);
            Console.WriteLine(cookie);
            return 0;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("dsh-bridge: " + ex.Message);
            return 1;
        }
    }

    /// Ask the plugin for the current authenticated URL.</summary>
    private static string BridgeUrl(string home, string port)
    {
        string secretPath = Path.Combine(home, "local-bridge.secret");
        string secret = File.ReadAllText(secretPath).Trim();

        HttpWebRequest request = (HttpWebRequest)WebRequest.Create(
            "http://127.0.0.1:" + port + "/local-bridge/auth");
        request.Method = "GET";
        request.Timeout = TimeoutMs;
        request.ReadWriteTimeout = TimeoutMs;
        // A loopback call must never travel through a proxy.
        request.Proxy = null;
        request.Headers["X-DSH-Bridge-Secret"] = secret;

        string body;
        using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
        using (StreamReader reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
        {
            body = reader.ReadToEnd();
        }

        // {"ok":true,"url":"http://...","origin":"...","secretPath":"..."}
        int at = body.IndexOf("\"url\"", StringComparison.Ordinal);
        if (at < 0) throw new InvalidOperationException("the bridge returned no URL");
        int colon = body.IndexOf(':', at);
        int open = body.IndexOf('"', colon);
        int close = body.IndexOf('"', open + 1);
        if (open < 0 || close < 0) throw new InvalidOperationException("the bridge returned no URL");
        return body.Substring(open + 1, close - open - 1).Replace("\\/", "/");
    }

    /// Exchange the token URL for the session cookie DSH issues.</summary>
    private static string SessionCookie(string url)
    {
        HttpWebRequest request = (HttpWebRequest)WebRequest.Create(url);
        request.Method = "GET";
        request.Timeout = TimeoutMs;
        request.ReadWriteTimeout = TimeoutMs;
        request.Proxy = null;
        // The 303 target needs the cookie this very response is issuing, so
        // following the redirect would answer 401. Keep the 303 in hand.
        request.AllowAutoRedirect = false;

        HttpWebResponse response = null;
        try
        {
            response = (HttpWebResponse)request.GetResponse();
            return CookieFrom(response);
        }
        catch (WebException error)
        {
            response = error.Response as HttpWebResponse;
            if (response == null) throw;
            return CookieFrom(response);
        }
        finally
        {
            if (response != null) response.Close();
        }
    }

    private static string CookieFrom(HttpWebResponse response)
    {
        foreach (string value in response.Headers.GetValues("Set-Cookie"))
        {
            if (value.StartsWith("dsh-auth-", StringComparison.Ordinal))
            {
                int end = value.IndexOf(';');
                return end < 0 ? value : value.Substring(0, end);
            }
        }
        throw new InvalidOperationException("no cookie was issued");
    }
}
