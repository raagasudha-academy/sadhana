// Test the actual sign-in presentation without connecting to Cognito.
import { createRoot } from 'react-dom/client';
import { AuthCard } from '../src/CloudAuth';
import CognitoPassword from '../src/CognitoPassword';
import '../src/portalStyles';
import '../src/authPolish.css';

createRoot(document.getElementById('root')!).render(
  <AuthCard title="Sign in to Sadhana">
    <CognitoPassword
      region="us-east-1"
      clientId="fixture"
      apiUrl=""
      emailLoginProxy={false}
      onAuthenticated={() => {}}
      onManagedLogin={() => {}}
    />
  </AuthCard>,
);
