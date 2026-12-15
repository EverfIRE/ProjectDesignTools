using System.Runtime.InteropServices.JavaScript;
using System.Runtime.Versioning;
using System.Text;
using ACadSharp.IO;

[SupportedOSPlatform("browser")]
internal static partial class Program
{
    private const int MaxPreviewBytes = 10 * 1024 * 1024;

    private static void Main() => Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);

    [JSExport]
    internal static byte[] Convert([JSMarshalAs<JSType.Array<JSType.Number>>] byte[] bytes)
    {
        if (bytes.Length > MaxPreviewBytes)
            throw new InvalidDataException("DWG preview input exceeds the size limit.");

        using var input = new MemoryStream(bytes, writable: false);
        using var reader = new DwgReader(input);
        var drawing = reader.Read();
        using var output = new PreviewStream();
        using (var writer = new DxfWriter(output, drawing, false))
            writer.Write();
        return output.ToArray();
    }

    private sealed class PreviewStream : MemoryStream
    {
        public override void Write(byte[] buffer, int offset, int count)
        {
            CheckLength(count);
            base.Write(buffer, offset, count);
        }

        public override void Write(ReadOnlySpan<byte> buffer)
        {
            CheckLength(buffer.Length);
            base.Write(buffer);
        }

        public override void WriteByte(byte value)
        {
            CheckLength(1);
            base.WriteByte(value);
        }

        private void CheckLength(int count)
        {
            if (count > MaxPreviewBytes - Position)
                throw new InvalidDataException("Converted DWG preview exceeds the size limit.");
        }
    }
}
