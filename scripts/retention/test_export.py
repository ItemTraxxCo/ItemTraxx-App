import hashlib, json, unittest
from unittest.mock import patch
import export

def report(i=0):
    doc = json.dumps({'id':str(i),'number':9007199254740993})
    kind = 'client_error_reports'
    return json.dumps({'kind':kind,'row_id':str(i),'document':doc,
                       'fingerprint':hashlib.sha256((kind+':'+doc).encode()).hexdigest()}).encode()

class RecoveryTests(unittest.TestCase):
    def test_rejects_scope_drift(self):
        self.assertEqual(export.validate(b''),[])
        self.assertEqual(len(export.validate(report())),1)
        for rows in [report().replace(b'9007',b'1007'),report()+b'\n'+report(),
                     b'\n'.join(report(i) for i in range(101))]:
            with self.assertRaises(ValueError):
                export.validate(rows)
    @patch('export.os.environ', {'CREDENTIALS_DIRECTORY':'/tmp'})
    @patch('export.sys.argv', ['export.py','--scheduled'])
    @patch('export.pathlib.Path.read_bytes',return_value=b'{}')
    def test_receipts_require_verified_upload(self,_):
        with patch('export.sql',return_value=report()) as call,patch('export.upload',side_effect=RuntimeError):
            with self.assertRaises(RuntimeError):
                export.main()
            self.assertEqual(call.call_count,1)
        with patch('export.sql',side_effect=[report(),b'1']) as call,patch('export.upload',return_value='b'*64) as upload:
            export.main()
            self.assertIn('attest_batch',call.call_args.args[1])
            self.assertNotIn('9007199254740993',call.call_args.args[1])
            self.assertEqual(upload.call_args.args[1],report()+b'\n')
if __name__=='__main__':
    unittest.main()
